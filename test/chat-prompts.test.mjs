import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatPrompts, getStaticPromptResult } from '../src/contract.js';

test('Choose the same seven tasks in Korean and English without changing the underlying contract', () => {
  const ko = chatPrompts('ko_KR.UTF-8');
  const en = chatPrompts('en-US');
  assert.equal(ko.length, 7);
  assert.equal(ko[6].title, '팀에 공유할 답장 작성');
  assert.equal(en[6].title, 'Draft a team update');
  assert.deepEqual(ko.map(p=>p.name),en.map(p=>p.name));
  const output = getStaticPromptResult('team_handoff', {summary:'Café review', stray:'ignored'}, 'directory');
  const text = output.messages[0].content.text;
  assert.match(text,/Café review/);
  assert.match(text,/explicitly approve/);
  assert.match(text,/Never post on selection/);
  assert.doesNotMatch(text,/ignored/);
});
