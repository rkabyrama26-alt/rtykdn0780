import crypto from 'crypto';
import { execFile, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import JSZip from 'jszip';
import { db } from '../src/db/index.ts';
import { builds } from '../src/db/schema.ts';
import type {
  BuildDiagnostic,
  BuildFormat,
  BuildMode,
  IdeProjectMetadata,
  ProjectFile,
  ProjectSigningConfig,
  ProjectStack,
} from '../src/types/app-builder.ts';
import { lintProjectFileStatic, sanitizeProjectFilePath } from '../src/utils/builder-logic.ts';
import { decryptSecret, generateKeystoreFile, getProjectKeystorePath } from './keystore.ts';
import { eq } from 'drizzle-orm';

const execFileAsync = promisify(execFile);

export const BUILD_OUTPUT_DIR = path.resolve(process.cwd(), 'storage', 'builds');
export const WORKSPACE_ROOT = path.resolve(process.cwd(), 'storage', 'workspaces');
fs.mkdirSync(BUILD_OUTPUT_DIR, { recursive: true });
fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });

export interface ToolchainStatus {
  javaAvailable: boolean;
  javaVersion: string | null;
  androidSdkPath: string | null;
  apksignerAvailable: boolean;
  gradleBinary: string | null;
  flutterBinary: string | null;
}

export function detectToolchain(): ToolchainStatus {
  const androidSdkCandidates = [
    process.env['ANDROID_HOME'],
    process.env['ANDROID_SDK_ROOT'],
    '/opt/android-sdk',
  ].filter(Boolean) as string[];

  const androidSdkPath =
    androidSdkCandidates.find((dir) => fs.existsSync(path.join(dir, 'platforms', 'android-34', 'android.jar'))) ||
    null;

  const apksignerAvailable = Boolean(
    androidSdkPath && fs.existsSync(path.join(androidSdkPath, 'build-tools', '34.0.0', 'apksigner')),
  );

  const gradleCandidates = ['/opt/gradle/bin/gradle', '/usr/bin/gradle'];
  const gradleBinary = gradleCandidates.find((p) => fs.existsSync(p)) || null;

  const flutterCandidates = [
    process.env['FLUTTER_HOME'] ? path.join(process.env['FLUTTER_HOME'], 'bin', 'flutter') : '',
    '/opt/flutter/bin/flutter',
  ].filter(Boolean);
  const flutterBinary = flutterCandidates.find((p) => fs.existsSync(p)) || null;

  const javaAvailable = fs.existsSync('/usr/bin/javac') || fs.existsSync('/usr/lib/jvm/java-17-openjdk-amd64/bin/javac');

  return {
    javaAvailable,
    javaVersion: javaAvailable ? 'OpenJDK 17' : null,
    androidSdkPath,
    apksignerAvailable,
    gradleBinary,
    flutterBinary,
  };
}

function parseCompilerDiagnostics(output: string, workspaceDir: string): BuildDiagnostic[] {
  const diagnostics: BuildDiagnostic[] = [];
  const seen = new Set<string>();
  const lines = output.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const javaMatch = line.match(/^(?:e:\s*)?(?:file:\/\/)?([^\s:]+\.(?:java|kt|xml|gradle|dart)):(\d+)(?::(\d+))?:\s*(?:error|Error):\s*(.+)$/);
    if (javaMatch) {
      const rel = path.relative(workspaceDir, javaMatch[1]).replace(/\\/g, '/');
      const file = rel.startsWith('..') ? path.basename(javaMatch[1]) : rel;
      const lineNum = Number(javaMatch[2]) || 1;
      const col = javaMatch[3] ? Number(javaMatch[3]) : undefined;
      const msg = javaMatch[4].trim();
      const key = `${file}:${lineNum}:${msg}`;
      if (!seen.has(key)) {
        seen.add(key);
        diagnostics.push({
          file,
          line: lineNum,
          column: col,
          severity: 'error',
          message: msg,
          messageAr: `خطأ برمجي في ${file} بالسطر ${lineNum}: ${msg}`,
        });
      }
      continue;
    }

    const ktMatch = line.match(/^e:\s*(?:file:\/\/)?([^\s:]+\.kt):(\d+):(\d+)\s+(.+)$/);
    if (ktMatch) {
      const rel = path.relative(workspaceDir, ktMatch[1]).replace(/\\/g, '/');
      const file = rel.startsWith('..') ? path.basename(ktMatch[1]) : rel;
      const lineNum = Number(ktMatch[2]) || 1;
      const col = Number(ktMatch[3]) || 1;
      const msg = ktMatch[4].trim();
      const key = `${file}:${lineNum}:${msg}`;
      if (!seen.has(key)) {
        seen.add(key);
        diagnostics.push({
          file,
          line: lineNum,
          column: col,
          severity: 'error',
          message: msg,
          messageAr: `خطأ Kotlin في ${file} (السطر ${lineNum}): ${msg}`,
        });
      }
    }
  }

  return diagnostics.slice(0, 30);
}

function runCommandStreaming(
  cmd: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  onLog: (chunk: string) => void,
  timeoutMs = 240_000,
): Promise<{ code: number; fullOutput: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let fullOutput = '';
    const killGroup = () => {
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
      }
    };
    const timer = setTimeout(() => {
      killGroup();
      reject(new Error(`تجاوزت عملية البناء المهلة المحددة (${Math.round(timeoutMs / 1000)} ثانية).`));
    }, timeoutMs);

    child.stdout.on('data', (d: Buffer) => {
      const text = d.toString('utf8');
      fullOutput += text;
      onLog(text);
    });
    child.stderr.on('data', (d: Buffer) => {
      const text = d.toString('utf8');
      fullOutput += text;
      onLog(text);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      killGroup();
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      killGroup();
      resolve({ code: code ?? 1, fullOutput });
    });
  });
}

function findFileRecursive(dir: string, predicate: (filePath: string) => boolean): string | null {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFileRecursive(full, predicate);
      if (hit) return hit;
    } else if (predicate(full)) {
      return full;
    }
  }
  return null;
}

function ensureSigningBlockInGradle(
  gradleContent: string,
  opts: {
    packageName: string;
    versionCode: number;
    versionName: string;
    keystorePath?: string;
    keystorePassword?: string;
    keyAlias?: string;
    keyPassword?: string;
  },
): string {
  let out = gradleContent;
  if (/applicationId\s+["'][^"']*["']/.test(out)) {
    out = out.replace(/applicationId\s+["'][^"']*["']/, `applicationId "${opts.packageName}"`);
  }
  if (/versionCode\s+\d+/.test(out)) {
    out = out.replace(/versionCode\s+\d+/, `versionCode ${opts.versionCode}`);
  }
  if (/versionName\s+["'][^"']*["']/.test(out)) {
    out = out.replace(/versionName\s+["'][^"']*["']/, `versionName "${opts.versionName}"`);
  }

  if (opts.keystorePath && opts.keystorePassword && opts.keyAlias && opts.keyPassword) {
    const escapedPath = opts.keystorePath.replace(/\\/g, '/').replace(/"/g, '\\"');
    const escapedStorePwd = opts.keystorePassword.replace(/"/g, '\\"');
    const escapedKeyPwd = opts.keyPassword.replace(/"/g, '\\"');
    const escapedAlias = opts.keyAlias.replace(/"/g, '\\"');
    const signingBlock = `  signingConfigs {
    appBuilderRelease {
      storeFile file("${escapedPath}")
      storePassword "${escapedStorePwd}"
      keyAlias "${escapedAlias}"
      keyPassword "${escapedKeyPwd}"
    }
  }`;
    if (!out.includes('signingConfigs')) {
      out = out.replace(/android\s*\{/, `android {\n${signingBlock}`);
    }
    if (/buildTypes\s*\{/.test(out)) {
      if (/release\s*\{/.test(out)) {
        out = out.replace(/release\s*\{/, `release {\n      signingConfig signingConfigs.appBuilderRelease`);
      } else {
        out = out.replace(/buildTypes\s*\{/, `buildTypes {\n    release {\n      signingConfig signingConfigs.appBuilderRelease\n    }`);
      }
    } else {
      out = out.replace(
        signingBlock,
        `${signingBlock}\n  buildTypes {\n    release {\n      signingConfig signingConfigs.appBuilderRelease\n    }\n  }`,
      );
    }
  }
  return out;
}

export async function runAndroidBuildWorker(params: {
  buildId: number;
  projectId: number;
  stack: ProjectStack;
  format: BuildFormat;
  buildMode: BuildMode;
  appName: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  files: ProjectFile[];
  metadata: IdeProjectMetadata;
  signingConfig?: ProjectSigningConfig | null;
}): Promise<void> {
  const logLines: string[] = [];
  const pushLog = (msg: string) => {
    const clean = msg.trimEnd();
    if (!clean) return;
    const ts = new Date().toISOString().split('T')[1].replace('Z', '');
    for (const ln of clean.split(/\r?\n/)) {
      logLines.push(`[${ts}] ${ln}`);
    }
  };

  const updateBuildRow = async (patch: Record<string, unknown>) => {
    await db.update(builds).set(patch).where(eq(builds.id, params.buildId));
  };

  const workspaceDir = path.resolve(WORKSPACE_ROOT, `build_${params.buildId}`);
  if (!workspaceDir.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error('Invalid workspace directory');
  }

  try {
    pushLog(`بدء بناء مشروع "${params.appName}" (${params.stack.toUpperCase()} / ${params.format.toUpperCase()})`);
    pushLog(`الحزمة: ${params.packageName} | الإصدار: ${params.versionName} (Code ${params.versionCode})`);

    await updateBuildRow({
      status: 'compiling',
      progress: 12,
      buildLogs: logLines.join('\n'),
    });

    if (params.format === 'source') {
      const zip = new JSZip();
      for (const f of params.files) {
        const safeRel = sanitizeProjectFilePath(f.path);
        if (safeRel) zip.file(safeRel, f.content);
      }
      const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const fileName = `${params.packageName}-src-v${params.versionName}.zip`;
      const outPath = path.resolve(BUILD_OUTPUT_DIR, fileName);
      fs.writeFileSync(outPath, buffer);
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      pushLog(`تم تصدير كود المشروع الكامل (${fileName}, ${(buffer.length / 1024).toFixed(1)} KB).`);
      await updateBuildRow({
        status: 'completed',
        progress: 100,
        fileName,
        fileSizeBytes: buffer.length,
        sha256,
        buildLogs: logLines.join('\n'),
        completedAt: new Date(),
      });
      return;
    }

    const staticDiagnostics: BuildDiagnostic[] = [];
    for (const file of params.files) {
      staticDiagnostics.push(...lintProjectFileStatic(file));
    }
    if (staticDiagnostics.length > 0) {
      pushLog(`تم اكتشاف ${staticDiagnostics.length} خطأ برمجي قبل بدء التجميع:`);
      for (const d of staticDiagnostics) {
        pushLog(`ERROR ${d.file}:${d.line} -> ${d.message}`);
      }
      await updateBuildRow({
        status: 'failed',
        progress: 15,
        diagnostics: staticDiagnostics,
        errorMessage: staticDiagnostics[0].messageAr,
        buildLogs: logLines.join('\n'),
      });
      return;
    }

    const toolchain = detectToolchain();
    if (!toolchain.androidSdkPath || !toolchain.gradleBinary || !toolchain.javaAvailable) {
      const missing: string[] = [];
      if (!toolchain.javaAvailable) missing.push('OpenJDK 17');
      if (!toolchain.androidSdkPath) missing.push('Android SDK 34');
      if (!toolchain.gradleBinary) missing.push('Gradle 8.7');
      const errMsg = `بيئة تجميع Android غير مكتملة على الخادم (${missing.join('، ')}). يرجى تشغيل scripts/setup-toolchain.sh.`;
      pushLog(errMsg);
      await updateBuildRow({
        status: 'failed',
        progress: 20,
        errorMessage: errMsg,
        buildLogs: logLines.join('\n'),
      });
      return;
    }

    if (params.stack === 'flutter' && !toolchain.flutterBinary) {
      const errMsg =
        'Flutter SDK غير مثبت حالياً على خادم البناء لتجميع مشاريع Dart/Flutter. شغّل INSTALL_FLUTTER=1 bash scripts/setup-toolchain.sh على خادم البناء.';
      pushLog(errMsg);
      await updateBuildRow({
        status: 'failed',
        progress: 20,
        errorMessage: errMsg,
        buildLogs: logLines.join('\n'),
      });
      return;
    }

    fs.rmSync(workspaceDir, { recursive: true, force: true });
    fs.mkdirSync(workspaceDir, { recursive: true });

    for (const f of params.files) {
      const safeRel = sanitizeProjectFilePath(f.path);
      if (!safeRel) continue;
      const dest = path.resolve(workspaceDir, safeRel);
      if (!dest.startsWith(workspaceDir + path.sep)) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, f.content, 'utf8');
    }

    let keystorePath: string | undefined;
    let keystorePassword: string | undefined;
    let keyAlias: string | undefined;
    let keyPassword: string | undefined;
    let usedCustomKey = false;

    if (
      params.signingConfig?.hasCustomKeystore &&
      params.signingConfig.keystoreFileName &&
      params.signingConfig.keystoreAlias &&
      params.signingConfig.storePasswordEnc &&
      params.signingConfig.keyPasswordEnc
    ) {
      const candidate = getProjectKeystorePath(params.projectId, params.signingConfig.keystoreFileName);
      if (fs.existsSync(candidate)) {
        keystorePath = candidate;
        keystorePassword = decryptSecret(params.signingConfig.storePasswordEnc);
        keyAlias = params.signingConfig.keystoreAlias;
        keyPassword = decryptSecret(params.signingConfig.keyPasswordEnc);
        usedCustomKey = true;
        pushLog(`استخدام مفتاح التوقيع الخاص للمشروع (Alias: ${keyAlias}).`);
      }
    }

    if (!keystorePath && params.buildMode === 'release') {
      const autoPath = getProjectKeystorePath(params.projectId, 'auto_release.p12');
      const autoPass = crypto
        .createHash('sha256')
        .update(`appbuilder-auto-key-${params.projectId}`)
        .digest('hex')
        .slice(0, 20);
      if (!fs.existsSync(autoPath)) {
        pushLog('إنشاء مفتاح توقيع دائم للمشروع لضمان قبول التحديثات على Android...');
        const gen = await generateKeystoreFile({
          projectId: params.projectId,
          alias: 'appbuilder',
          storePassword: autoPass,
          keyPassword: autoPass,
          commonName: params.appName,
        });
        if (gen.filePath !== autoPath && fs.existsSync(gen.filePath)) {
          fs.renameSync(gen.filePath, autoPath);
        }
      }
      keystorePath = autoPath;
      keystorePassword = autoPass;
      keyAlias = 'appbuilder';
      keyPassword = autoPass;
    }

    const pkgPath = params.packageName.replace(/\./g, '/');

    if (params.stack === 'web') {
      const assetsWwwDir = path.join(workspaceDir, 'app', 'src', 'main', 'assets', 'www');
      fs.mkdirSync(assetsWwwDir, { recursive: true });
      const wwwDir = path.join(workspaceDir, 'www');
      if (fs.existsSync(wwwDir)) {
        fs.cpSync(wwwDir, assetsWwwDir, { recursive: true, force: true });
      }
      if (!fs.existsSync(path.join(workspaceDir, 'settings.gradle'))) {
        fs.writeFileSync(
          path.join(workspaceDir, 'settings.gradle'),
          `pluginManagement {\n  repositories { google(); mavenCentral(); gradlePluginPortal() }\n}\ndependencyResolutionManagement {\n  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)\n  repositories { google(); mavenCentral() }\n}\nrootProject.name = "${params.appName.replace(/"/g, '')}"\ninclude(":app")\n`,
        );
      }
      if (!fs.existsSync(path.join(workspaceDir, 'build.gradle'))) {
        fs.writeFileSync(
          path.join(workspaceDir, 'build.gradle'),
          `plugins {\n  id "com.android.application" version "8.2.2" apply false\n}\n`,
        );
      }
      if (!fs.existsSync(path.join(workspaceDir, 'gradle.properties'))) {
        fs.writeFileSync(
          path.join(workspaceDir, 'gradle.properties'),
          `org.gradle.jvmargs=-Xmx1536m -XX:MaxMetaspaceSize=512m\norg.gradle.daemon=false\nandroid.useAndroidX=true\n`,
        );
      }
      const javaMainPath = path.join(workspaceDir, 'app', 'src', 'main', 'java', pkgPath, 'MainActivity.java');
      if (!fs.existsSync(javaMainPath)) {
        fs.mkdirSync(path.dirname(javaMainPath), { recursive: true });
        fs.writeFileSync(
          javaMainPath,
          `package ${params.packageName};\nimport android.app.Activity;\nimport android.os.Bundle;\nimport android.webkit.WebView;\nimport android.webkit.WebViewClient;\npublic class MainActivity extends Activity {\n  @Override protected void onCreate(Bundle s) {\n    super.onCreate(s);\n    WebView w = new WebView(this);\n    w.getSettings().setJavaScriptEnabled(true);\n    w.getSettings().setDomStorageEnabled(true);\n    w.setWebViewClient(new WebViewClient());\n    w.loadUrl("file:///android_asset/www/index.html");\n    setContentView(w);\n  }\n}\n`,
        );
      }
    }

    const androidRoot = params.stack === 'flutter' ? path.join(workspaceDir, 'android') : workspaceDir;
    fs.mkdirSync(androidRoot, { recursive: true });
    fs.writeFileSync(path.join(androidRoot, 'local.properties'), `sdk.dir=${toolchain.androidSdkPath}\n`, 'utf8');

    const appGradlePath = path.join(androidRoot, 'app', 'build.gradle');
    if (fs.existsSync(appGradlePath)) {
      const originalGradle = fs.readFileSync(appGradlePath, 'utf8');
      const patchedGradle = ensureSigningBlockInGradle(originalGradle, {
        packageName: params.packageName,
        versionCode: params.versionCode,
        versionName: params.versionName,
        keystorePath,
        keystorePassword,
        keyAlias,
        keyPassword,
      });
      fs.writeFileSync(appGradlePath, patchedGradle, 'utf8');
    }

    await updateBuildRow({
      status: 'compiling',
      progress: 35,
      signedWithCustomKey: usedCustomKey,
      buildLogs: logLines.join('\n'),
    });

    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ANDROID_HOME: toolchain.androidSdkPath,
      ANDROID_SDK_ROOT: toolchain.androidSdkPath,
      GRADLE_USER_HOME: process.env['GRADLE_USER_HOME'] || '/root/.gradle',
      PUB_CACHE: process.env['PUB_CACHE'] || '/opt/pub-cache',
    };

    let artifactSourcePath: string | null = null;

    if (params.stack === 'flutter' && toolchain.flutterBinary) {
      pushLog('تشغيل flutter pub get ثم flutter build...');
      const pubRes = await runCommandStreaming(
        toolchain.flutterBinary,
        ['--suppress-analytics', 'pub', 'get'],
        workspaceDir,
        childEnv,
        pushLog,
        180_000,
      );
      if (pubRes.code !== 0) {
        const diags = parseCompilerDiagnostics(pubRes.fullOutput, workspaceDir);
        await updateBuildRow({
          status: 'failed',
          progress: 45,
          diagnostics: diags,
          errorMessage: diags[0]?.messageAr || 'فشل تحميل حزم pubspec.yaml عبر Flutter.',
          buildLogs: logLines.join('\n'),
        });
        return;
      }

      const flArgs = [
        '--suppress-analytics',
        'build',
        params.format === 'aab' ? 'appbundle' : 'apk',
        params.buildMode === 'debug' ? '--debug' : '--release',
      ];
      const buildRes = await runCommandStreaming(
        toolchain.flutterBinary,
        flArgs,
        workspaceDir,
        childEnv,
        pushLog,
        300_000,
      );
      if (buildRes.code !== 0) {
        const diags = parseCompilerDiagnostics(buildRes.fullOutput, workspaceDir);
        await updateBuildRow({
          status: 'failed',
          progress: 65,
          diagnostics: diags,
          errorMessage: diags[0]?.messageAr || 'فشل تجميع مشروع Flutter. راجع سجل الأخطاء.',
          buildLogs: logLines.join('\n'),
        });
        return;
      }

      const ext = params.format === 'aab' ? '.aab' : '.apk';
      artifactSourcePath = findFileRecursive(path.join(workspaceDir, 'build', 'app', 'outputs'), (p) =>
        p.endsWith(ext),
      );
    } else {
      const gradleTask =
        params.format === 'aab'
          ? params.buildMode === 'debug'
            ? 'bundleDebug'
            : 'bundleRelease'
          : params.buildMode === 'debug'
            ? 'assembleDebug'
            : 'assembleRelease';

      pushLog(`تشغيل مهمة Gradle: ${gradleTask} --no-daemon`);
      let lastDbFlush = 0;
      const gradleRes = await runCommandStreaming(
        toolchain.gradleBinary,
        [
          gradleTask,
          '--no-daemon',
          '--console=plain',
          '-Dkotlin.compiler.execution.strategy=in-process',
          '-Dorg.gradle.daemon=false',
        ],
        workspaceDir,
        childEnv,
        (chunk) => {
          pushLog(chunk);
          const now = Date.now();
          if (now - lastDbFlush > 2500) {
            lastDbFlush = now;
            void updateBuildRow({
              progress: Math.min(82, 40 + Math.floor(logLines.length / 3)),
              buildLogs: logLines.join('\n'),
            }).catch(() => {});
          }
        },
        300_000,
      );

      if (gradleRes.code !== 0) {
        const diags = parseCompilerDiagnostics(gradleRes.fullOutput, workspaceDir);
        const firstErr =
          diags[0]?.messageAr ||
          'فشل تجميع مشروع Android عبر Gradle. راجع تفاصيل الخطأ في Console.';
        await updateBuildRow({
          status: 'failed',
          progress: 70,
          diagnostics: diags,
          errorMessage: firstErr,
          buildLogs: logLines.join('\n'),
        });
        return;
      }

      const ext = params.format === 'aab' ? '.aab' : '.apk';
      const searchRoot = path.join(workspaceDir, 'app', 'build', 'outputs');
      artifactSourcePath = findFileRecursive(searchRoot, (p) => p.endsWith(ext));
    }

    if (!artifactSourcePath || !fs.existsSync(artifactSourcePath)) {
      const errMsg = 'اكتمل Gradle دون العثور على ملف الحزمة الناتج (.apk / .aab).';
      pushLog(errMsg);
      await updateBuildRow({
        status: 'failed',
        progress: 85,
        errorMessage: errMsg,
        buildLogs: logLines.join('\n'),
      });
      return;
    }

    await updateBuildRow({
      status: 'packaging',
      progress: 90,
      buildLogs: logLines.join('\n'),
    });

    if (params.format === 'apk' && toolchain.apksignerAvailable) {
      const apksigner = path.join(toolchain.androidSdkPath, 'build-tools', '34.0.0', 'apksigner');
      try {
        const { stdout: verifyOut } = await execFileAsync(apksigner, ['verify', '--verbose', artifactSourcePath]);
        pushLog(`تم التحقق من صلاحية التوقيع الرقمي عبر apksigner: ${verifyOut.split('\n')[0] || 'Verifies OK'}`);
      } catch (err) {
        pushLog(`تحذير apksigner: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const ext = params.format === 'aab' ? 'aab' : 'apk';
    const outFileName = `${params.packageName}-v${params.versionName}-b${params.versionCode}-${params.buildMode}.${ext}`;
    const outPath = path.resolve(BUILD_OUTPUT_DIR, outFileName);
    if (!outPath.startsWith(BUILD_OUTPUT_DIR + path.sep)) {
      throw new Error('Invalid output path');
    }
    fs.copyFileSync(artifactSourcePath, outPath);

    const fileBuffer = fs.readFileSync(outPath);
    const sha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    pushLog(`اكتمل البناء بنجاح! الملف جاهز للتثبيت: ${outFileName} (${(fileBuffer.length / 1024).toFixed(1)} KB)`);
    pushLog(`SHA-256: ${sha256}`);

    await updateBuildRow({
      status: 'completed',
      progress: 100,
      fileName: outFileName,
      fileSizeBytes: fileBuffer.length,
      sha256,
      buildLogs: logLines.join('\n'),
      diagnostics: [],
      completedAt: new Date(),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'حدث خطأ غير متوقع أثناء عملية البناء.';
    pushLog(`خطأ حرج: ${msg}`);
    await updateBuildRow({
      status: 'failed',
      errorMessage: msg,
      buildLogs: logLines.join('\n'),
    });
  } finally {
    fs.rmSync(workspaceDir, { recursive: true, force: true });
  }
}
