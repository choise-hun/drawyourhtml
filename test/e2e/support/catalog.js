// TPL-1b: 템플릿 카탈로그를 바꿔 끼우는 도우미
'use strict';

function item(id, patch = {}) {
  return {
    id,
    version: 1,
    kind: 'screen',
    title: id,
    author: 'drawyourhtml',
    license: '자체 제작',
    category: '대시보드',
    tags: [],
    rank: 0,
    updatedAt: '2026-12-01T00:00:00Z',
    summary: '검사용 화면',
    requires: [],
    excludes: [],
    thumbnailKey: 'order-list',
    sourceKey: 'order-list',
    format: 'single',
    widths: [1280],
    states: ['default'],
    slots: [],
    presetRefs: [],
    defaultPreset: null,
    ...patch,
  };
}

const catalogWith = (page, items) =>
  page.route('**/templates/catalog.json', (route) => route.fulfill({ json: { schema: 'dyh.catalog/v1', version: 1, items } }));

module.exports = { item, catalogWith };
