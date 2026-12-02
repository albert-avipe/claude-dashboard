'use strict';

const FINISHED = new Set(['completed', 'complete', 'done', 'failed', 'cancelled', 'canceled', 'killed', 'stopped', 'exited', 'error']);

// Publishing an Artifact arms a monitor that watches it for new versions and comments for as
// long as the session lives. It is no work the session is waiting on, so it never makes a card
// "Background task". A Monitor the agent starts itself has a description of its own and counts.
const ARTIFACT_WATCH = /^live updates for artifact\b/i;

function isArtifactWatch(task) {
  return task.type === 'monitor' && ARTIFACT_WATCH.test(String(task.description || ''));
}

// Whether a Stop event's background_tasks hold work still running: a shell command, a subagent,
// a workflow or a monitor, but not an Artifact's watch.
function hasBackgroundWork(tasks) {
  return (Array.isArray(tasks) ? tasks : []).some(
    (task) => task && !FINISHED.has(String(task.status).toLowerCase()) && !isArtifactWatch(task),
  );
}

module.exports = { hasBackgroundWork };
