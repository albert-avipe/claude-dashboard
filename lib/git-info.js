'use strict';
const fs = require('fs');
const path = require('path');
const { readText } = require('./fsutil');

const EMPTY = { repo: '', worktree: '', branch: '' };

function gitInfo(cwd) {
  try {
    let dir = path.resolve(cwd);
    for (let i = 0; i < 40; i++) {
      const dotGit = path.join(dir, '.git');
      let stat = null;
      try {
        stat = fs.statSync(dotGit);
      } catch {}
      if (stat) {
        let gitDir = dotGit;
        let repoRoot = dir;
        let worktree = '';
        if (stat.isFile()) {
          const match = /^gitdir:\s*(.+)$/m.exec(readText(dotGit) || '');
          if (!match) return { ...EMPTY };
          gitDir = path.resolve(dir, match[1].trim());
          const common = (readText(path.join(gitDir, 'commondir')) || '').trim();
          if (common) {
            repoRoot = path.dirname(path.resolve(gitDir, common));
            worktree = path.basename(dir);
          }
        }
        const head = (readText(path.join(gitDir, 'HEAD')) || '').trim();
        const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
        return {
          repo: path.basename(repoRoot),
          worktree,
          branch: ref ? ref[1] : head.slice(0, 8),
        };
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {}
  return { ...EMPTY };
}

module.exports = { gitInfo };
