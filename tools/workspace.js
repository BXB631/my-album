const fs = require('node:fs');
const path = require('node:path');

// 素材和产物在仓库外。未配置的克隆仍沿用仓库上一级目录。
const root = path.resolve(__dirname, '..');
const config = path.join(root, 'workspace.local.json');
const directory = fs.existsSync(config) ? require(config).directory : '..';
const workspace = path.resolve(root, directory);
const relative = path.relative(root, workspace);
if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) {
  throw new Error('请在 workspace.local.json 中指定仓库外的目录');
}
if (!fs.statSync(workspace).isDirectory()) {
  throw new Error(`工作区路径不是目录：${workspace}`);
}
module.exports = workspace;
