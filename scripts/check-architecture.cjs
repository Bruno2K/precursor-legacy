'use strict';
const fs = require('node:fs'),
  path = require('node:path');
function filesUnder(directory) {
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? filesUnder(path.join(directory, entry.name))
        : /\.(?:js|cjs)$/.test(entry.name)
          ? [path.join(directory, entry.name)]
          : [],
    );
}
function inspectArchitecture(root = path.resolve(__dirname, '..')) {
  const sourceRoot = path.join(root, 'src'),
    files = filesUnder(sourceRoot),
    graph = new Map(),
    violations = [];
  const relative = (file) => path.relative(root, file).replaceAll('\\', '/');
  for (const file of files) {
    const name = relative(file),
      source = fs.readFileSync(file, 'utf8'),
      dependencies = [];
    if (
      /^src\/(http|realtime|workers)\//.test(name) &&
      /\b(?:SELECT|INSERT INTO|UPDATE|DELETE FROM)\s+/.test(source)
    )
      violations.push(name + ': SQL belongs to a module or platform repository');
    for (const match of source.matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
      if (!match[1].startsWith('.')) continue;
      let target = path.resolve(path.dirname(file), match[1]);
      if (!fs.existsSync(target) || !fs.statSync(target).isFile())
        target = fs.existsSync(target + '.js') ? target + '.js' : path.join(target, 'index.js');
      if (!fs.existsSync(target)) {
        violations.push(name + ': unresolved ' + match[1]);
        continue;
      }
      const targetName = relative(target);
      dependencies.push(target);
      if (name.startsWith('src/') && targetName.startsWith('lib/'))
        violations.push(name + ': imports a legacy facade ' + targetName);
      if (
        name.startsWith('src/modules/') &&
        !/^src\/(modules|platform|integrations)\//.test(targetName)
      )
        violations.push(name + ': domain depends on transport or process ' + targetName);
      if (name.startsWith('src/platform/') && !targetName.startsWith('src/platform/'))
        violations.push(name + ': platform depends on application ' + targetName);
      if (
        name.startsWith('src/integrations/') &&
        !/^src\/(platform|integrations)\//.test(targetName)
      )
        violations.push(name + ': integration imports application ' + targetName);
      const sourceModule = name.match(/^src\/modules\/([^/]+)\//)?.[1];
      const targetModule = targetName.match(/^src\/modules\/([^/]+)\//)?.[1];
      if (
        sourceModule !== targetModule &&
        targetName.startsWith('src/modules/') &&
        !/^src\/modules\/[^/]+\/index.js$/.test(targetName) &&
        !name.startsWith('src/services/')
      )
        violations.push(name + ': use the module public API, not ' + targetName);
    }
    graph.set(file, dependencies);
  }
  const active = new Set(),
    visited = new Set();
  function visit(file, trail = []) {
    if (active.has(file)) {
      violations.push('Circular dependency: ' + [...trail, file].map(relative).join(' -> '));
      return;
    }
    if (visited.has(file) || !graph.has(file)) return;
    active.add(file);
    for (const dependency of graph.get(file)) visit(dependency, [...trail, file]);
    active.delete(file);
    visited.add(file);
  }
  for (const file of files) visit(file);
  return {
    files: files.length,
    edges: [...graph.values()].reduce((total, dependencies) => total + dependencies.length, 0),
    violations,
  };
}
if (require.main === module) {
  const result = inspectArchitecture();
  if (result.violations.length) {
    console.error(result.violations.join('\n'));
    process.exitCode = 1;
  } else
    console.log(
      `Architecture: ${result.files} files, ${result.edges} dependencies, no forbidden edges or cycles.`,
    );
}
module.exports = { inspectArchitecture };
