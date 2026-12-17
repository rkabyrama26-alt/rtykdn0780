import crypto from 'crypto';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export const KEYSTORE_DIR = path.resolve(process.cwd(), 'storage', 'keystores');
fs.mkdirSync(KEYSTORE_DIR, { recursive: true });

let fallbackKeyBuffer: Buffer | null = null;

function getEncryptionKey(): Buffer {
  const envKey = process.env['KEYSTORE_ENCRYPTION_KEY'] || process.env['AUTH_SESSION_SECRET'];
  if (envKey && envKey.length >= 16) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  if (!fallbackKeyBuffer) {
    const seed = `${process.cwd()}:appbuilder-keystore-seal`;
    fallbackKeyBuffer = crypto.createHash('sha256').update(seed).digest();
  }
  return fallbackKeyBuffer;
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const key = getEncryptionKey();
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(sealed: string): string {
  const parts = sealed.split(':');
  if (parts.length !== 3) {
    throw new Error('صيغة مفتاح التشفير غير صالحة.');
  }
  const [ivHex, tagHex, dataHex] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function getProjectKeystorePath(projectId: number, fileName?: string): string {
  const safeName = fileName
    ? path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_')
    : `project_${projectId}.p12`;
  const resolved = path.resolve(KEYSTORE_DIR, `p_${projectId}_${safeName}`);
  if (!resolved.startsWith(KEYSTORE_DIR + path.sep)) {
    throw new Error('Invalid keystore path');
  }
  return resolved;
}

export async function generateKeystoreFile(params: {
  projectId: number;
  alias: string;
  storePassword: string;
  keyPassword: string;
  commonName: string;
  organization?: string;
  country?: string;
}): Promise<{ filePath: string; fileName: string; sha256Fingerprint: string }> {
  const alias = params.alias.trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'appbuilderkey';
  const fileName = `${alias}.p12`;
  const filePath = getProjectKeystorePath(params.projectId, fileName);

  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }

  const cn = (params.commonName || 'App Builder Developer').replace(/[,=]/g, ' ').trim();
  const org = (params.organization || 'App Builder').replace(/[,=]/g, ' ').trim();
  const country = (params.country || 'SA').replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase() || 'SA';
  const dname = `CN=${cn}, O=${org}, C=${country}`;

  await execFileAsync('keytool', [
    '-genkeypair',
    '-v',
    '-keystore',
    filePath,
    '-storetype',
    'PKCS12',
    '-keyalg',
    'RSA',
    '-keysize',
    '2048',
    '-validity',
    '10000',
    '-alias',
    alias,
    '-storepass',
    params.storePassword,
    '-keypass',
    params.keyPassword,
    '-dname',
    dname,
  ]);

  const sha256Fingerprint = await readKeystoreFingerprint(filePath, alias, params.storePassword);
  return { filePath, fileName, sha256Fingerprint };
}

export async function readKeystoreFingerprint(
  filePath: string,
  alias: string,
  storePassword: string,
): Promise<string> {
  const { stdout } = await execFileAsync('keytool', [
    '-list',
    '-v',
    '-keystore',
    filePath,
    '-alias',
    alias,
    '-storepass',
    storePassword,
  ]);
  const match = stdout.match(/SHA256:\s*([A-F0-9:]+)/i);
  return match ? match[1] : 'VERIFIED';
}
