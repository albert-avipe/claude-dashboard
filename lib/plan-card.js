'use strict';
const fs = require('fs');
const path = require('path');
const { atomicWrite } = require('./fsutil');

// The comment the agent puts at the top of a plan it presents in plan mode, where it cannot run
// update-card.js itself:
//   <!-- claude-dashboard title="..." description="..." ticket="ABC-1" ticket="ABC-2" -->
const MARKER = /<!--\s*claude-dashboard\b([\s\S]*?)-->/;
const ATTRIBUTE = /(\w+)\s*=\s*"([^"]*)"/g;

function parseMarker(plan) {
  const match = MARKER.exec(plan || '');
  if (!match) return null;
  const card = { tickets: [] };
  for (const [, name, value] of match[1].matchAll(ATTRIBUTE)) {
    if (name === 'ticket') card.tickets.push(value);
    else if (name === 'title' || name === 'description') card[name] = value.trim();
  }
  return card;
}

const IDENTIFIER = /\b[A-Z][A-Z0-9_]*-\d+\b|\bPR\s*#?\d+\b|#\d+\b/g;
// Words a plan heading opens with that only say it is a plan.
const PLAN_PREFIX = /^(pla(n)?( d'implementaci[óo]| de treball)?|implementation plan|plan de implementaci[óo]n)\s*[:\-–—]\s*/i;

function cleanHeading(text) {
  return text
    .replace(/[*_`]/g, '')
    .replace(PLAN_PREFIX, '')
    .replace(IDENTIFIER, '')
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s:\-–—,]+|[\s:\-–—,]+$/g, '')
    .trim();
}

// A provisional card from the plan itself, for a plan presented without the comment: its first
// heading as the title, its first paragraph as the description. No tickets: a plan names tickets
// it only refers to as readily as the one it works on.
function fallbackCard(plan) {
  const lines = String(plan || '').split(/\r?\n/);
  const heading = lines.find((line) => /^#{1,6}\s+\S/.test(line));
  const title = heading ? cleanHeading(heading.replace(/^#{1,6}\s+/, '')).slice(0, 120) : '';
  if (!title) return null;
  const paragraph = lines.find((line) => line.trim() && !/^\s*(#|<!--|[-*+]\s|\d+\.\s|\||```)/.test(line));
  const sentence = paragraph ? paragraph.trim().replace(/[*_`]/g, '').split(/(?<=[.!?])\s/)[0] : '';
  const description = (sentence || title).slice(0, 200);
  return { title, description, tickets: [] };
}

// The plan as the user should read it: the comment is meant for the dashboard only, and the plan
// dialog shows it as text.
function stripMarker(plan) {
  return String(plan || '').replace(new RegExp(`${MARKER.source}[ \\t]*(\\r?\\n)*`), '');
}

const TRANSCRIPT_TAIL_BYTES = 4 * 1024 * 1024;

// The plan file Claude Code gave this session, as its transcript last recorded it.
function planFilePath(transcriptPath) {
  if (!transcriptPath) return null;
  let fd;
  try {
    fd = fs.openSync(transcriptPath, 'r');
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, TRANSCRIPT_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, size - length);
    const matches = [...buffer.toString('utf8').matchAll(/"planFilePath":("(?:[^"\\]|\\.)*")/g)];
    return matches.length ? JSON.parse(matches[matches.length - 1][1]) : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// The plan dialog shows the session's plan file, which the agent wrote with the comment in it, so
// the comment comes out of the file too. Only a file that holds this very comment is touched.
function stripMarkerFromPlanFile(transcriptPath, plan) {
  const file = planFilePath(transcriptPath);
  const marker = MARKER.exec(plan || '');
  if (!file || !marker || path.extname(file).toLowerCase() !== '.md') return false;
  const text = fs.readFileSync(file, 'utf8');
  if (!text.includes(marker[0])) return false;
  atomicWrite(file, stripMarker(text));
  return true;
}

module.exports = { parseMarker, fallbackCard, stripMarker, stripMarkerFromPlanFile };
