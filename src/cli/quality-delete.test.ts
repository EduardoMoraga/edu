import { describe, expect, it } from 'vitest';
import { blocksDestructiveDelete } from './quality-delete.js';

const unix = { cwd: '/work/my project', repo: '/work/my project', home: '/home/edu', windows: false };
const win = {
  cwd: String.raw`C:\Work\My Project`, repo: String.raw`C:\Work\My Project`,
  home: String.raw`C:\Users\Edu`, windows: true,
};

describe('destructive delete guard', () => {
  it.each([
    'rm -rf /',
    'rm -rf ..',
    'rm -rf /home',
    'cd .. && rm -rf *',
    'rm "-rf" /',
    'rm "-r" "-f" .git',
    'sh -ec "rm -rf /"',
    'bash -xc "rm -rf .git"',
    'bash -euc "rm -rf .git"',
    'rm -fr -- /',
    'rm -rf -- --help /',
    'sudo rm -rf /',
    "bash -lc 'rm -rf /'",
    'rm -R --force ~/',
    'rm --recursive --force "$HOME"',
    'rm -rf "/work/my project/"',
    'rm -rf /work/my\\ project',
    'rm -rf .',
    'rm -rf ./.git/',
    'rm -rf .git/objects',
    'rm -rf ./dist .git',
    'rm -rf /*',
    'echo ready && rm -rf .git',
    'rm -rf .git <<EOF\nEOF',
    'cd src && rm -rf ..',
  ])('blocks POSIX command %s', command => {
    expect(blocksDestructiveDelete(command, unix)).toBe(true);
  });

  it.each([
    String.raw`Remove-Item C:\ -Recurse -Force`,
    String.raw`Remove-Item -Force -Recurse -LiteralPath "c:\work\MY PROJECT"`,
    String.raw`Remove-Item -Recurse -Force -Path $env:USERPROFILE`,
    String.raw`Remove-Item -Recurse -Force -Path ".\dist",".\.git"`,
    String.raw`rm -Force -Recurse .\.GIT`,
    String.raw`del /s /q C:\*.*`,
    String.raw`del /SQ "%USERPROFILE%\*"`,
    String.raw`del "C:\Work\My Project\*" /s /q`,
    String.raw`cmd.exe /d /c del /s /q ".git\*"`,
    String.raw`cmd /c "del /s /q C:\*"`,
    String.raw`pwsh -NoProfile -Command 'Remove-Item -Recurse -Force C:\'`,
    String.raw`rmdir /S /Q "\\server\share\"`,
    String.raw`Set-Location .\src; Remove-Item -Recurse -Force ..`,
    String.raw`Remove-Item -Recurse -Force ..`,
    String.raw`Remove-Item -Recurse -Force C:\Users`,
    String.raw`rd /s /q C:\Users`,
    String.raw`del /s /q C:\Work\*`,
    String.raw`rd /s/q C:`,
    String.raw`rmdir /s/q .git`,
    String.raw`del /s/q/f C:\*`,
    String.raw`rd /sq C:\Users`,
    String.raw`Remove-Item -Recurse -Force -Path:C:\Users`,
    String.raw`Remove-Item -Recurse -Force -LiteralPath:"C:\Users\Edu"`,
    String.raw`Remove-Item -r -fo C:\Users`,
    String.raw`ri -rec -fo .`,
    String.raw`Remove-Item -r -fo -Path:C:\Users -Exclude .git`,
    String.raw`cmd /c "del /s /q "C:\Work\My Project\*""`,
    String.raw`cmd /s /c "del /s /q "C:\Work\My  Project\..\My Project\*""`,
    String.raw`rm -rf /c/Users/Edu`,
    String.raw`rm -rf "/c/Work/My Project"`,
    'rd /s/q C:\\',
    'Remove-Item -Recurse -Force -Path:C:\\',
  ])('blocks Windows command %s', command => {
    expect(blocksDestructiveDelete(command, win)).toBe(true);
  });

  it.each([
    'rm -rf ./dist',
    'rm -r ./dist',
    'rm -rf file.git',
    'rm -rf .gitignore',
    'rm -rf --help /',
    'rm -rf "~/dist"',
    "rm -rf '~'",
    "rm -rf '$HOME'",
    "rm -rf '/*'",
    'rm -rf ../another-project',
    'rm -rf /workspace',
    'rm -rf /work/.*',
    'rm -rf /work/*.*',
    'echo "rm -rf /; rm -rf ~/"',
    'echo ready # ; rm -rf /',
    'echo ready \\; rm -rf /',
    'cat <<EOF\nrm -rf /\nEOF',
    'cd dist && rm -rf .',
    "bash -lc 'echo rm -rf /'",
    'bash ./safe-script.sh -ec "rm -rf /"',
  ])('allows POSIX command %s', command => {
    expect(blocksDestructiveDelete(command, unix)).toBe(false);
  });

  it.each([
    String.raw`Remove-Item -Recurse -Force .\dist`,
    'Remove-Item -Recurse -Force -WhatIf C:\\',
    String.raw`Remove-Item -Recurse -Force -LiteralPath 'C:\*'`,
    String.raw`del /s /q ".\dist\*"`,
    String.raw`cmd /c del /s /q ".\dist\*"`,
    String.raw`Write-Host 'Remove-Item -Recurse -Force C:\; del /s /q *'`,
    String.raw`Remove-Item -Recurse -Force .\dist -Exclude .git`,
    String.raw`Remove-Item -Recurse -Force .\dist -Filter .git`,
    String.raw`Remove-Item -Recurse -Force .\dist -Include .git,objects`,
    String.raw`Remove-Item -Recurse -Force .\dist -ErrorAction .git`,
    String.raw`Remove-Item -r -f C:\Users\Edu`,
    String.raw`cmd /c "del /s /q "C:\Work\My Project\dist\*""`,
    String.raw`rm -rf "/c/Work/My Project/dist"`,
  ])('allows Windows command %s', command => {
    expect(blocksDestructiveDelete(command, win)).toBe(false);
  });
});
