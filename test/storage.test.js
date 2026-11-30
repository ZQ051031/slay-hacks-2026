import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeNoteEdit, readLegacyState, updateWorkspace } from '../lib/storage.js';

test('a note edit based on stale state retains the latest notes, cards and review history', () => {
  const card = { question: { id: 'card' }, due: '2026-12-08' };
  const base = readLegacyState({ getItem: () => JSON.stringify({ notes: 'Original', cards: [card], reviewDays: [] }) });
  const newer = { ...mergeNoteEdit(base, base.notes, 'Newer notes'), reviewDays: ['2026-12-07'], revision: 1 };
  const conflicted = mergeNoteEdit(newer, base.notes, 'Other draft');
  assert.deepEqual(conflicted, {
    notes: 'Newer notes', cards: [card], reviewDays: ['2026-12-07'], noteCopies: ['Other draft'], revision: 1,
  });
  assert.deepEqual(mergeNoteEdit(conflicted, base.notes, 'Other draft'), conflicted);
});

test('an unavailable database retains in-memory work without reporting a successful save', async () => {
  const state = readLegacyState();
  const result = await updateWorkspace(null, state, latest => mergeNoteEdit(latest, latest.notes, 'In-memory notes'));
  assert.equal(result.saved, false);
  assert.equal(result.state.notes, 'In-memory notes');
});
