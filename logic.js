const fs = require('fs');
const path = require('path');

module.exports = {
  async onLoad(ctx) {
    return { defaultDir: ctx.activeCategoryPath || 'H:\\VSCode_ext' };
  },
  async onDestroy(ctx) { },
  actions: {
    async browseDir(payload, ctx) {
      const folder = await ctx.pickFolder();
      return { event: 'dirPicked', data: folder };
    },
    async checkNode(payload, ctx) {
      ctx.clearLog();
      ctx.log('Проверка версий Node.js и npm:\n');
      await ctx.runShell('node', ['-v'], 'C:\\');
      await ctx.runShell('npm', ['-v'], 'C:\\');
    },
    async create(payload, ctx) {
      if (!payload.dir || !payload.id) {
        ctx.notify('Укажите папку и идентификатор расширения!', true);
        return;
      }
      ctx.clearLog();
      if (!fs.existsSync(payload.dir)) fs.mkdirSync(payload.dir, { recursive: true });

      const args = [
        '--yes', '--package', 'yo', '--package', 'generator-code', '--', 'yo', 'code',
        '--quick',
        '--extensionType=' + payload.type,
        '--extensionDisplayName="' + (payload.displayName || payload.id) + '"',
        '--extensionId=' + payload.id,
        '--extensionDescription="' + (payload.desc || 'VSCodium extension') + '"',
        '--pkgManager=npm',
        '--bundler=unbundled',
        payload.gitInit ? '--gitInit' : '--no-gitInit'
      ];

      ctx.log('Запуск генератора Yeoman в тихом режиме...\n');
      const code = await ctx.runShell('npx', args, payload.dir);

      if (code === 0) {
        const extPath = path.join(payload.dir, payload.id);

        // Чистим README.md от шаблонного текста, чтобы vsce не ругался при первой сборке
        const readmePath = path.join(extPath, 'README.md');
        if (fs.existsSync(readmePath)) {
          fs.writeFileSync(readmePath, '# ' + (payload.displayName || payload.id) + '\n\n' + (payload.desc || ''), 'utf8');
        }

        if (payload.installVsce && fs.existsSync(extPath)) {
          ctx.log('\nУстановка @vscode/vsce для упаковки в .vsix...\n');
          await ctx.runShell('npm', ['install', '-D', '@vscode/vsce', '@types/mocha'], extPath);
        }

        ctx.registerCreatedProject(extPath);
        ctx.notify('Расширение ' + payload.id + ' успешно создано!');
      } else {
        ctx.notify('Ошибка при генерации расширения. Проверьте логи.', true);
      }
    }
  },

  detect(projectDir) {
    const pkgPath = path.join(projectDir, 'package.json');
    if (!fs.existsSync(pkgPath)) return null;
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (!pkg.engines || !pkg.engines.vscode) return null; // Отличаем расширение от обычного Node.js
      return {
        pkgName: pkg.name || path.basename(projectDir),
        version: pkg.version || '0.0.1',
        description: pkg.description || 'Расширение VSCodium / VS Code',
        badgeText: 'VSCodium Ext • v' + (pkg.version || '0.0.1'),
        meta: { displayName: pkg.displayName || pkg.name }
      };
    } catch {
      return null;
    }
  },

  updateDescription(projectDir, newDesc) {
    const pkgPath = path.join(projectDir, 'package.json');
    if (!fs.existsSync(pkgPath)) return false;
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    pkg.description = newDesc;
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2), 'utf8');
    return true;
  },

  manageActions: {
    async compile(project, payload, ctx) {
      ctx.clearLog();
      const c = await ctx.runShell('npm', ['run', 'compile'], project.fullPath);
      if (c === 0) ctx.notify('TypeScript успешно скомпилирован!');
    },
    async package(project, payload, ctx) {
      ctx.clearLog();
      const c = await ctx.runShell('npx', ['vsce', 'package', '--allow-missing-repository', '--no-dependencies'], project.fullPath);
      if (c === 0) ctx.notify('Пакет .vsix успешно собран!');
    },
    async install(project, payload, ctx) {
      const vsix = fs.readdirSync(project.fullPath).find(f => f.endsWith('.vsix'));
      if (!vsix) return ctx.notify('Файл .vsix не найден! Сначала нажмите «Собрать .vsix».', true);
      ctx.clearLog();
      const c = await ctx.runShell('codium', ['--install-extension', vsix, '--force'], project.fullPath);
      if (c === 0) ctx.notify(`Расширение ${vsix} установлено! Перезагрузите окно.`);
    }
  },


};