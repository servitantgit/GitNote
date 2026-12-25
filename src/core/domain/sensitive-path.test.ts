import { describe, expect, it } from 'vitest';
import { classifySensitiveWorkspacePath } from './sensitive-path';

describe('classifySensitiveWorkspacePath', () => {
  it.each([
    ['.env', 'env'],
    ['.env.local', 'env'],
    ['prod.env', 'env'],
    ['.ENV', 'env'],
    ['config/.env.production', 'env'],
    ['.env.example.local', 'env'],
    ['a/.npmrc', 'credential-config'],
    ['.netrc', 'credential-config'],
    ['.envrc', 'credential-config'],
    ['.pypirc', 'credential-config'],
    ['.git/config', 'git-internal'],
    ['x/.git/hooks/pre-commit', 'git-internal'],
    ['.git', 'git-internal'],
    ['private.pem', 'secret-material'],
    ['certs/server.key', 'secret-material'],
    ['id_rsa', 'secret-material'],
    ['id_ed25519', 'secret-material'],
    ['folder\\.env', 'env'],
  ] as const)('flags %s as %s', (path, reason) => {
    expect(classifySensitiveWorkspacePath(path)).toBe(reason);
  });

  it.each([
    '.env.example', '.env.sample', '.env.template', '.env.dist',
    'example.env', 'sample.env', '.gitignore', '.gitattributes',
    '.gitmodules', '.gitconfig', 'id_ed25519.pub', 'config.json',
    'notes.md', 'environment.txt', 'env.example.md',
  ])('does not flag %s', path => {
    expect(classifySensitiveWorkspacePath(path)).toBeNull();
  });
});
