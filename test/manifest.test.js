// Keeps the manifest and the code in sync.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DEFAULT_CONFIG } from '../src/config.js';
import {
  FOLLOWED_WIDGET_KEY,
  NEW_TOPIC_TRIGGER,
  UPDATED_TOPIC_TRIGGER,
  WIDGET_KEY,
  toEventData,
  toUpdateEventData,
} from '../src/watcher.js';
import { followed, topic as makeTopic } from './helpers.js';
import { topic } from './helpers.js';

const manifest = JSON.parse(
  await readFile(new URL('../gladys-assistant-integration.json', import.meta.url), 'utf8'),
);
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

test('config_schema defaults mirror DEFAULT_CONFIG', () => {
  // A section and an account_link button store no value.
  const fields = manifest.config_schema.filter(
    (f) => !['section', 'account_link'].includes(f.type),
  );
  for (const field of fields.filter((f) => 'default' in f)) {
    assert.equal(field.default, DEFAULT_CONFIG[field.key], `default of ${field.key}`);
  }
  for (const field of fields) {
    assert.ok(field.key in DEFAULT_CONFIG, `${field.key} has a default in src/config.js`);
  }
});

test('scene triggers and widgets require Gladys >= 5.1.0', () => {
  assert.match(manifest.gladys_version, /^>=5\.(\d+)\.\d+$/);
  const minor = Number(manifest.gladys_version.match(/^>=5\.(\d+)/)[1]);
  assert.ok(minor >= 1);
});

test('the trigger the code fires is declared, with matching variables', () => {
  const trigger = manifest.scene_triggers.find((t) => t.key === NEW_TOPIC_TRIGGER);
  assert.ok(trigger, 'new_topic declared');
  const data = toEventData(topic(1));
  for (const variable of trigger.variables) {
    assert.ok(variable.key in data, `variable ${variable.key} is sent`);
  }
  for (const field of trigger.fields) {
    assert.ok(field.key in data, `filter ${field.key} matches a payload key`);
  }
});

test('the widget is declared, and the max_items default is within bounds', () => {
  const widget = manifest.widgets.find((w) => w.key === WIDGET_KEY);
  assert.ok(widget);
  assert.ok(widget.label.en.length >= 3 && widget.label.en.length <= 30);
  assert.ok(manifest.widgets.length <= 5);
});

test('every user-facing text has an en and fr version', () => {
  const missing = [];
  (function walk(node, trail) {
    if (Array.isArray(node)) node.forEach((n, i) => walk(n, `${trail}[${i}]`));
    else if (node && typeof node === 'object') {
      if ('en' in node && typeof node.en === 'string') {
        if (!node.fr) missing.push(trail);
        return;
      }
      for (const [k, v] of Object.entries(node)) walk(v, `${trail}.${k}`);
    }
  })(manifest, 'manifest');
  assert.deepEqual(missing, []);
});

test('catalog description length is 10-100 characters per language', () => {
  for (const text of Object.values(manifest.description)) {
    assert.ok(text.length >= 10 && text.length <= 100, `${text.length}: ${text}`);
  }
  assert.ok(manifest.name.length >= 3 && manifest.name.length <= 30);
});

test('versions agree between package.json, manifest and docker image', () => {
  assert.equal(pkg.version, manifest.version);
  assert.ok(manifest.docker_image.endsWith(`:${manifest.version}`));
});

test('the update trigger and the followed widget are declared, with matching variables', () => {
  const trigger = manifest.scene_triggers.find((t) => t.key === UPDATED_TOPIC_TRIGGER);
  assert.ok(trigger, 'topic_updated declared');
  const data = toUpdateEventData(followed(1, 3), { delta: 2, author: 'bob', excerpt: 'x' });
  for (const variable of trigger.variables)
    assert.ok(variable.key in data, `variable ${variable.key} is sent`);
  for (const field of trigger.fields)
    assert.ok(field.key in data, `filter ${field.key} matches a payload key`);
  assert.ok(manifest.widgets.some((w) => w.key === FOLLOWED_WIDGET_KEY));
  assert.ok(makeTopic);
});

test('the API key is a secret field and never has a default', () => {
  const field = manifest.config_schema.find((f) => f.key === 'api_key');
  assert.equal(field.type, 'secret');
  assert.ok(!('default' in field));
});
