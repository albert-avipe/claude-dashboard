'use strict';
const fs = require('fs');
const path = require('path');
const { readText } = require('./fsutil');

const EMPTY = { repo: '', worktree: '', branch: '', repoUrl: '' };

// Browser URL of the "origin" remote, for the common GitHub/GitLab/Bitbucket URL shapes.
function originWebUrl(configText) {
  const section = /\[remote "origin"\]([^[]*)/.exec(configText || '');
  const url = section && /^\s*url\s*=\s*(.+?)\s*$/m.exec(section[1]);
  if (!url) return '';
  const raw = url[1];
  const scp = /^[\w.-]+@([\w.-]+):(.+?)(\.git)?\/?$/.exec(raw);
  if (scp) return `https://${scp[1]}/${scp[2]}`;
  const parsed = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([\w.-]+)(?::\d+)?\/(.+?)(\.git)?\/?$/.exec(raw);
  return parsed ? `https://${parsed[1]}/${parsed[2]}` : '';
}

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
        let commonDir = dotGit;
        let repoRoot = dir;
        let worktree = '';
        if (stat.isFile()) {
          const match = /^gitdir:\s*(.+)$/m.exec(readText(dotGit) || '');
          if (!match) return { ...EMPTY };
          gitDir = path.resolve(dir, match[1].trim());
          commonDir = gitDir;
          const common = (readText(path.join(gitDir, 'commondir')) || '').trim();
          if (common) {
            commonDir = path.resolve(gitDir, common);
            repoRoot = path.dirname(commonDir);
            worktree = path.basename(dir);
          }
        }
        const head = (readText(path.join(gitDir, 'HEAD')) || '').trim();
        const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
        return {
          repo: path.basename(repoRoot),
          worktree,
          branch: ref ? ref[1] : head.slice(0, 8),
          repoUrl: originWebUrl(readText(path.join(commonDir, 'config'))),
        };
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {}
  return { ...EMPTY };
}

module.exports = { gitInfo, originWebUrl };
