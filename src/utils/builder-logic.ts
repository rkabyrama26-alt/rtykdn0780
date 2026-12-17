import type {
  BuildDiagnostic,
  IdeProjectMetadata,
  ProjectFile,
  ProjectStack,
  SubscriptionPlan,
} from '../types/app-builder.ts';

export function validatePackageName(pkg: string): { valid: boolean; error?: string } {
  const trimmed = (pkg || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Package Name مطلوب (مثال: com.appbuilder.myapp).' };
  }
  const regex = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
  if (!regex.test(trimmed)) {
    return {
      valid: false,
      error: 'يجب أن يتكون Package Name من مقطعين أو أكثر بأحرف صغيرة (مثال: com.appbuilder.demo).',
    };
  }
  if (trimmed.length > 100) {
    return { valid: false, error: 'Package Name طويل جداً.' };
  }
  return { valid: true };
}

export function validateVersionName(version: string): boolean {
  return /^\d+\.\d+(\.\d+)?$/.test((version || '').trim());
}

export function sanitizeExternalUrl(url: string | undefined | null): string {
  if (!url) return '#';
  const trimmed = url.trim();
  if (!trimmed) return '#';
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return '#';
  }
  return '#';
}

export function sanitizeProjectFilePath(rawPath: string): string | null {
  if (!rawPath || typeof rawPath !== 'string') return null;
  if (rawPath.includes('\0')) return null;
  const normalized = rawPath.replace(/\\/g, '/').trim().replace(/^\/+/, '');
  if (!normalized || normalized.endsWith('/')) return null;
  const segments = normalized.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..')) return null;
  return segments.join('/');
}

export function detectStackFromFiles(files: ProjectFile[]): ProjectStack {
  const paths = files.map((f) => f.path.toLowerCase());
  if (paths.some((p) => p === 'pubspec.yaml' || p.endsWith('.dart'))) return 'flutter';
  if (paths.some((p) => p.endsWith('.kt') || p.endsWith('.kts'))) return 'kotlin';
  if (paths.some((p) => p.startsWith('www/') || p === 'index.html')) return 'web';
  if (paths.some((p) => p.endsWith('.java'))) return 'java';
  return 'web';
}

export function searchProjectFiles(
  files: ProjectFile[],
  query: string,
): Array<{ path: string; line: number; snippet: string }> {
  const needle = (query || '').trim().toLowerCase();
  if (!needle) return [];
  const results: Array<{ path: string; line: number; snippet: string }> = [];
  for (const file of files) {
    const lines = file.content.split('\n');
    for (let idx = 0; idx < lines.length; idx++) {
      if (lines[idx].toLowerCase().includes(needle)) {
        results.push({
          path: file.path,
          line: idx + 1,
          snippet: lines[idx].trim().slice(0, 140),
        });
        if (results.length >= 120) return results;
      }
    }
  }
  return results;
}

export function lintProjectFileStatic(file: ProjectFile): BuildDiagnostic[] {
  const diagnostics: BuildDiagnostic[] = [];
  const p = file.path.toLowerCase();
  const content = file.content || '';

  if (p.endsWith('.json')) {
    try {
      JSON.parse(content);
    } catch (err) {
      diagnostics.push({
        file: file.path,
        line: 1,
        severity: 'error',
        message: err instanceof Error ? err.message : 'Invalid JSON syntax',
        messageAr: 'خطأ في بنية ملف JSON — تحقق من الفواصل والأقواس.',
      });
    }
    return diagnostics;
  }

  if (
    p.endsWith('.java') ||
    p.endsWith('.kt') ||
    p.endsWith('.dart') ||
    p.endsWith('.js') ||
    p.endsWith('.css') ||
    p.endsWith('.gradle')
  ) {
    let depth = 0;
    let firstUnclosedLine = 1;
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i].replace(/\/\/.*$/, '');
      let inStr: string | null = null;
      for (let c = 0; c < lineText.length; c++) {
        const ch = lineText[c];
        const prev = c > 0 ? lineText[c - 1] : '';
        if (inStr) {
          if (ch === inStr && prev !== '\\') inStr = null;
          continue;
        }
        if (ch === '"' || ch === "'") {
          inStr = ch;
          continue;
        }
        if (ch === '{') {
          if (depth === 0) firstUnclosedLine = i + 1;
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth < 0) {
            diagnostics.push({
              file: file.path,
              line: i + 1,
              column: c + 1,
              severity: 'error',
              message: 'Unexpected closing brace "}"',
              messageAr: 'قوس إغلاق "}" زائد في هذا السطر.',
            });
            return diagnostics;
          }
        }
      }
    }
    if (depth > 0) {
      diagnostics.push({
        file: file.path,
        line: firstUnclosedLine,
        severity: 'error',
        message: `Unclosed "{" brace (${depth} remaining)`,
        messageAr: `قوس فتح "{" غير مغلق (المتبقي ${depth}).`,
      });
    }
  }

  if (p.endsWith('.xml')) {
    const trimmed = content.trim();
    if (trimmed && !trimmed.startsWith('<')) {
      diagnostics.push({
        file: file.path,
        line: 1,
        severity: 'error',
        message: 'XML document must start with "<"',
        messageAr: 'ملف XML يجب أن يبدأ بوسم "<" صحيح.',
      });
    }
  }

  return diagnostics;
}

export function parseGradleDependencies(gradleText: string): string[] {
  const deps: string[] = [];
  const regex = /(?:implementation|api)\s*\(?\s*["']([^"']+)["']\s*\)?/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(gradleText)) !== null) {
    if (!deps.includes(match[1])) deps.push(match[1]);
  }
  return deps;
}

export function injectGradleDependency(gradleText: string, artifactSpec: string): string {
  const clean = artifactSpec.trim();
  if (!clean) return gradleText;
  const existing = parseGradleDependencies(gradleText);
  if (existing.includes(clean)) return gradleText;
  const line = `  implementation "${clean}"`;
  if (/dependencies\s*\{/.test(gradleText)) {
    return gradleText.replace(/dependencies\s*\{/, `dependencies {\n${line}`);
  }
  return `${gradleText.trimEnd()}\n\ndependencies {\n${line}\n}\n`;
}

export function removeGradleDependency(gradleText: string, artifactSpec: string): string {
  const escaped = artifactSpec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lineRegex = new RegExp(`^.*(?:implementation|api)\\s*\\(?\\s*["']${escaped}["']\\s*\\)?.*\\r?\\n?`, 'gm');
  return gradleText.replace(lineRegex, '');
}

export function parsePubspecDependencies(pubspecText: string): string[] {
  const deps: string[] = [];
  const lines = pubspecText.split('\n');
  let inDeps = false;
  for (const line of lines) {
    if (/^dependencies:\s*$/.test(line)) {
      inDeps = true;
      continue;
    }
    if (inDeps && /^\S/.test(line) && line.trim() !== '') inDeps = false;
    if (inDeps) {
      const m = line.match(/^\s{2}([a-zA-Z0-9_]+):\s*(\^?[0-9][^\s#]*)/);
      if (m && m[1] !== 'flutter') deps.push(`${m[1]}: ${m[2]}`);
    }
  }
  return deps;
}

export function injectPubspecDependency(pubspecText: string, depSpec: string): string {
  const parts = depSpec.split(':').map((s) => s.trim());
  if (parts.length < 2) return pubspecText;
  const [name, version] = parts;
  if (pubspecText.includes(`${name}:`)) return pubspecText;
  if (/dependencies:\s*\n\s+flutter:\s*\n\s+sdk:\s*flutter/.test(pubspecText)) {
    return pubspecText.replace(
      /(dependencies:\s*\n\s+flutter:\s*\n\s+sdk:\s*flutter)/,
      `$1\n  ${name}: ${version}`,
    );
  }
  return `${pubspecText.trimEnd()}\n  ${name}: ${version}\n`;
}

export function removePubspecDependency(pubspecText: string, depSpec: string): string {
  const name = depSpec.split(':')[0].trim();
  const lineRegex = new RegExp(`^\\s{2}${name}:.*\\r?\\n?`, 'gm');
  return pubspecText.replace(lineRegex, '');
}

export function normalizeIdeMetadata(
  raw: Partial<IdeProjectMetadata> | null | undefined,
  stack: ProjectStack,
): IdeProjectMetadata {
  const defaultEntry =
    stack === 'flutter'
      ? 'lib/main.dart'
      : stack === 'web'
        ? 'www/index.html'
        : stack === 'java'
          ? 'app/src/main/java/MainActivity.java'
          : 'app/src/main/java/MainActivity.kt';
  return {
    minSdk: Number(raw?.minSdk) || 24,
    targetSdk: Number(raw?.targetSdk) || 34,
    compileSdk: Number(raw?.compileSdk) || 34,
    permissions: Array.isArray(raw?.permissions)
      ? raw!.permissions.filter((p) => typeof p === 'string')
      : ['android.permission.INTERNET'],
    dependencies: Array.isArray(raw?.dependencies)
      ? raw!.dependencies.filter((d) => typeof d === 'string')
      : [],
    entryFile: raw?.entryFile || defaultEntry,
  };
}

export function checkPlanQuota(params: {
  plan: Pick<SubscriptionPlan, 'maxProjects' | 'maxAiGenerations' | 'maxBuildsPerMonth' | 'allowAabExport'>;
  currentProjectsCount: number;
  aiCreditsUsed: number;
  buildsThisMonth: number;
  action: 'create_project' | 'ai_generate' | 'build_apk' | 'build_aab';
}): { allowed: boolean; reason?: string } {
  const { plan, currentProjectsCount, aiCreditsUsed, buildsThisMonth, action } = params;
  if (action === 'create_project' && currentProjectsCount >= plan.maxProjects) {
    return { allowed: false, reason: `وصلت إلى الحد الأقصى للمشاريع (${plan.maxProjects}) في باقتك الحالية.` };
  }
  if (action === 'ai_generate' && aiCreditsUsed >= plan.maxAiGenerations) {
    return { allowed: false, reason: `استنفدت رصيد الذكاء الاصطناعي (${plan.maxAiGenerations}) في باقتك الحالية.` };
  }
  if ((action === 'build_apk' || action === 'build_aab') && buildsThisMonth >= plan.maxBuildsPerMonth) {
    return { allowed: false, reason: `وصلت إلى الحد الشهري لعمليات البناء (${plan.maxBuildsPerMonth}).` };
  }
  if (action === 'build_aab' && !plan.allowAabExport) {
    return { allowed: false, reason: 'تصدير حزم Google Play (AAB) غير متاح في باقتك الحالية.' };
  }
  return { allowed: true };
}
