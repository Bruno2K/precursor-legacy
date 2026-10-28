'use strict';
const fs = require('node:fs');
const path = require('node:path');
const css = require('css-tree');
// Only known longhands: never infer shorthand expansion or flatten conditional/layer scopes.
const safeProperties = new Set([
  'color',
  'background-color',
  'height',
  'width',
  'min-height',
  'min-width',
  'max-height',
  'max-width',
  'display',
  'position',
  'top',
  'right',
  'bottom',
  'left',
  'z-index',
  'opacity',
  'overflow-x',
  'overflow-y',
  'font-size',
  'font-weight',
  'font-family',
  'line-height',
  'text-align',
  'text-transform',
  'letter-spacing',
  'align-items',
  'align-self',
  'justify-content',
  'justify-items',
  'flex-direction',
  'flex-wrap',
  'flex-grow',
  'flex-shrink',
  'flex-basis',
  'grid-template-columns',
  'grid-template-rows',
  'row-gap',
  'column-gap',
  'cursor',
  'visibility',
  'box-shadow',
  'outline-offset',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
]);
function optimize(source) {
  const errors = [];
  const ast = css.parse(source, { positions: true, onParseError: (error) => errors.push(error) });
  if (errors.length) throw new Error('CSS inválido: ' + errors[0].message);
  const edits = [];
  function visit(list) {
    const later = new Map();
    list
      .toArray()
      .reverse()
      .forEach((node) => {
        if (node.type === 'Atrule') {
          // Unknown at-rules can affect the cascade; stay within this sibling segment.
          later.clear();
          if (node.block && /^(media|supports|container)$/.test(node.name))
            visit(node.block.children);
          return;
        }
        if (
          node.type !== 'Rule' ||
          node.block.children.toArray().some((child) => child.type !== 'Declaration')
        ) {
          later.clear();
          return;
        }
        const selector = css.generate(node.prelude);
        const properties = later.get(selector) || new Map();
        later.set(selector, properties);
        node.block.children
          .toArray()
          .reverse()
          .forEach((declaration) => {
            const property = declaration.property.toLowerCase();
            if (property === 'all') {
              later.clear();
              return;
            }
            const value = css.generate(declaration.value);
            const key = property + '|' + !!declaration.important;
            const next = properties.get(key);
            const supported =
              !/^(revert|revert-layer)$/.test(next?.value || '') &&
              next &&
              (next.value === value ||
                (safeProperties.has(property) &&
                  !css.lexer.matchProperty(property, next.node.value).error));
            if (supported) edits.push([declaration.loc.start.offset, declaration.loc.end.offset]);
            // Keep the last declaration, not the earlier declaration being removed.
            if (!next) properties.set(key, { value, node: declaration });
          });
      });
  }
  visit(ast.children);
  let result = source;
  for (const [start, end] of edits.sort((a, b) => b[0] - a[0]))
    result = result.slice(0, start) + result.slice(end);
  return { source: result, removed: edits.length };
}
function styles(root) {
  const files = [
    'public/design-system.css',
    'public/login.css',
    'public/feedback.css',
    'public/ui-compat.css',
  ];
  function walk(directory) {
    for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
      const file = directory + '/' + entry.name;
      if (entry.isDirectory()) walk(file);
      else if (file.endsWith('.css')) files.push(file);
    }
  }
  walk('public/ui');
  walk('styles');
  return files.filter(
    (file) =>
      !['public/ui/operator/workspace.css', 'public/ui/supervisor/workspace.css'].includes(file),
  );
}
function check(root = path.resolve(__dirname, '..'), write = false) {
  let removed = 0;
  const issues = [];
  for (const file of styles(root)) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    const result = optimize(source);
    removed += result.removed;
    if (result.removed) {
      issues.push({ file, removed: result.removed });
      if (write) fs.writeFileSync(path.join(root, file), result.source);
    }
  }
  return { removed, issues };
}
if (require.main === module) {
  const result = check(undefined, process.argv.includes('--write'));
  console.info(JSON.stringify(result, null, 2));
  if (result.removed && !process.argv.includes('--write')) process.exitCode = 1;
}
module.exports = { optimize, check };
