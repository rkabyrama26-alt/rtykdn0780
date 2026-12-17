import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkPlanQuota,
  detectStackFromFiles,
  injectGradleDependency,
  injectPubspecDependency,
  lintProjectFileStatic,
  parseGradleDependencies,
  parsePubspecDependencies,
  removeGradleDependency,
  sanitizeExternalUrl,
  sanitizeProjectFilePath,
  searchProjectFiles,
  validatePackageName,
  validateVersionName,
} from './builder-logic.ts';

test('validatePackageName accepts valid Android application IDs and rejects invalid ones', () => {
  assert.equal(validatePackageName('com.appbuilder.store').valid, true);
  assert.equal(validatePackageName('net.dev_1.app2').valid, true);
  assert.equal(validatePackageName('invalid').valid, false);
  assert.equal(validatePackageName('Com.Upper.App').valid, false);
  assert.equal(validatePackageName('com.123.app').valid, false);
});

test('validateVersionName enforces numeric dot semver', () => {
  assert.equal(validateVersionName('1.0.0'), true);
  assert.equal(validateVersionName('2.4'), true);
  assert.equal(validateVersionName('v1.0.0'), false);
});

test('sanitizeExternalUrl blocks unsafe schemes and preserves http/https and relative paths', () => {
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), '#');
  assert.equal(sanitizeExternalUrl('https://example.com/app'), 'https://example.com/app');
  assert.equal(sanitizeExternalUrl('/uploads/logo.png'), '/uploads/logo.png');
});

test('sanitizeProjectFilePath blocks zip-slip traversal and normalizes slashes', () => {
  assert.equal(sanitizeProjectFilePath('../etc/passwd'), null);
  assert.equal(sanitizeProjectFilePath('app/../../secret.txt'), null);
  assert.equal(sanitizeProjectFilePath('/www\\index.html'), 'www/index.html');
  assert.equal(sanitizeProjectFilePath('app/src/main/java/MainActivity.kt'), 'app/src/main/java/MainActivity.kt');
});

test('detectStackFromFiles accurately identifies flutter, kotlin, java, and web projects', () => {
  assert.equal(detectStackFromFiles([{ path: 'pubspec.yaml', content: 'name: app' }]), 'flutter');
  assert.equal(detectStackFromFiles([{ path: 'app/src/main/java/MainActivity.kt', content: '' }]), 'kotlin');
  assert.equal(detectStackFromFiles([{ path: 'app/src/main/java/MainActivity.java', content: '' }]), 'java');
  assert.equal(detectStackFromFiles([{ path: 'www/index.html', content: '' }]), 'web');
});

test('searchProjectFiles locates case-insensitive matches with exact line numbers', () => {
  const hits = searchProjectFiles(
    [
      { path: 'www/index.html', content: '<h1>Hello</h1>\n<button id="tap">Tap</button>' },
      { path: 'www/app.js', content: 'console.log("TAP");' },
    ],
    'tap',
  );
  assert.equal(hits.length, 2);
  assert.deepEqual(hits[0], { path: 'www/index.html', line: 2, snippet: '<button id="tap">Tap</button>' });
  assert.equal(hits[1].path, 'www/app.js');
});

test('lintProjectFileStatic catches unclosed braces and invalid JSON', () => {
  const javaDiag = lintProjectFileStatic({
    path: 'MainActivity.java',
    content: 'public class MainActivity {\n  void run() {\n}',
  });
  assert.equal(javaDiag.length, 1);
  assert.equal(javaDiag[0].severity, 'error');

  const jsonDiag = lintProjectFileStatic({ path: 'data.json', content: '{ bad json' });
  assert.equal(jsonDiag.length, 1);
});

test('Gradle and pubspec dependency helpers add, parse, and remove packages cleanly', () => {
  const gradle = 'dependencies {\n}\n';
  const added = injectGradleDependency(gradle, 'com.squareup.okhttp3:okhttp:4.12.0');
  assert.deepEqual(parseGradleDependencies(added), ['com.squareup.okhttp3:okhttp:4.12.0']);
  const removed = removeGradleDependency(added, 'com.squareup.okhttp3:okhttp:4.12.0');
  assert.deepEqual(parseGradleDependencies(removed), []);

  const pub = 'dependencies:\n  flutter:\n    sdk: flutter\n';
  const pubAdded = injectPubspecDependency(pub, 'http: ^1.2.1');
  assert.deepEqual(parsePubspecDependencies(pubAdded), ['http: ^1.2.1']);
});

test('checkPlanQuota enforces project, build, and AAB constraints', () => {
  const freePlan = {
    maxProjects: 3,
    maxAiGenerations: 5,
    maxBuildsPerMonth: 10,
    allowAabExport: false,
  };
  assert.equal(checkPlanQuota({ plan: freePlan, currentProjectsCount: 3, aiCreditsUsed: 0, buildsThisMonth: 0, action: 'create_project' }).allowed, false);
  assert.equal(checkPlanQuota({ plan: freePlan, currentProjectsCount: 0, aiCreditsUsed: 0, buildsThisMonth: 0, action: 'build_aab' }).allowed, false);
  assert.equal(checkPlanQuota({ plan: freePlan, currentProjectsCount: 0, aiCreditsUsed: 0, buildsThisMonth: 0, action: 'build_apk' }).allowed, true);
});
