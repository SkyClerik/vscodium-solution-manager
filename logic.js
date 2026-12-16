const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

function checkCmd(cmd) {
  try { execSync(cmd, { stdio: 'ignore' }); return true; } catch { return false; }
}

module.exports = {
  async onLoad(ctx) {
    return { defaultDir: ctx.activeCategoryPath || 'H:\\Dart' };
  },
  async onDestroy(ctx) {},

  // Распознавание Flutter-проекта по pubspec.yaml
  detect(projectDir) {
    const pubspecPath = path.join(projectDir, 'pubspec.yaml');
    if (!fs.existsSync(pubspecPath)) return null;

    const content = fs.readFileSync(pubspecPath, 'utf8');
    const nameMatch = content.match(/^name:\s*(.+)$/m);
    const descMatch = content.match(/^description:\s*(?:\|\r?\n((?: {2}.*(?:\r?\n|$))+)|(.+))$/m);
    const verMatch = content.match(/^version:\s*(.+)$/m);

    let description = 'Нет описания';
    if (descMatch) {
      description = descMatch[1] ? descMatch[1].replace(/^ {2}/gm, '').trim() : descMatch[2].replace(/['"]/g, '').trim();
    }

    const platforms = ['windows', 'web', 'android', 'linux', 'ios', 'macos']
      .filter(p => fs.existsSync(path.join(projectDir, p)));

    return {
      pkgName: nameMatch ? nameMatch[1].trim() : path.basename(projectDir),
      version: verMatch ? verMatch[1].trim() : '1.0.0',
      description,
      badgeText: 'Flutter' + (platforms.length ? ' • ' + platforms.join(', ') : ''),
      meta: { platforms }
    };
  },

  // Сохранение описания прямо в pubspec.yaml
  updateDescription(projectDir, newDesc) {
    const pubspecPath = path.join(projectDir, 'pubspec.yaml');
    if (!fs.existsSync(pubspecPath)) return false;

    let content = fs.readFileSync(pubspecPath, 'utf8');
    const lines = (newDesc || 'Нет описания').split(/\r?\n/);
    const formattedDesc = lines.length > 1
      ? '|\n' + lines.map(l => '  ' + l).join('\n')
      : '"' + lines[0].replace(/"/g, '\\"') + '"';

    content = content.replace(/^description:.*(?:\r?\n {2}.*)*/m, 'description: ' + formattedDesc);
    if (!/^description:/m.test(content)) {
      content = content.replace(/^(name:.*)$/m, '$1\ndescription: ' + formattedDesc);
    }
    fs.writeFileSync(pubspecPath, content, 'utf8');
    return true;
  },

  actions: {
    async browseDir(payload, ctx) {
      return { event: 'dirPicked', data: await ctx.pickFolder() };
    },
    async doctor(payload, ctx) {
      ctx.clearLog();
      await ctx.runShell(ctx.globalConfig.sdkPath, ['doctor'], ctx.activeCategoryPath || 'C:\\');
    },
    async create(payload, ctx) {
      if (!payload.dir || !payload.name) return ctx.notify('Укажите папку и имя проекта!', true);
      ctx.clearLog();
      if (!fs.existsSync(payload.dir)) fs.mkdirSync(payload.dir, { recursive: true });

      let pkgName = payload.name.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^[0-9_]+/, '') || 'flutter_app';
      const args = ['create', payload.name, '--project-name=' + pkgName];
      if (payload.org) args.push('--org=' + payload.org);
      if (payload.empty) args.push('--empty');
      if (payload.platforms.length > 0) args.push('--platforms=' + payload.platforms.join(','));

      const code = await ctx.runShell(ctx.globalConfig.sdkPath, args, payload.dir);
      if (code === 0) {
        ctx.registerCreatedProject(path.join(payload.dir, payload.name));
        ctx.notify('Flutter проект ' + payload.name + ' создан!');
      }
    }
  },

  manageActions: {
    async build(project, payload, ctx) {
      ctx.clearLog();
      const sdk = ctx.globalConfig.sdkPath;
      const platform = payload.platform || 'windows';
      const mode = payload.mode === 'release' ? '--release' : '--debug';

      if (platform === 'linux') {
        if (!fs.existsSync(path.join(project.fullPath, 'linux'))) {
          await ctx.runShell(sdk, ['create', '.', '--platforms=linux'], project.fullPath);
        }
        if (checkCmd('wsl --status') && checkCmd('wsl bash -ic "which flutter"')) {
          const c = await ctx.runShell('wsl', ['bash', '-ic', '"flutter build linux --release"'], project.fullPath);
          if (c === 0) ctx.notify('Сборка Linux (WSL2) завершена!');
        } else if (checkCmd('docker info')) {
          const dockerArgs = [
            'run', '--rm', '-v', `"${project.fullPath}:/app"`, '-w', '/app',
            'ghcr.io/cirruslabs/flutter:stable', 'bash', '-c',
            '"apt-get update && apt-get install -y clang cmake ninja-build pkg-config libgtk-3-dev && flutter build linux --release"'
          ];
          const c = await ctx.runShell('docker', dockerArgs, project.fullPath);
          if (c === 0) ctx.notify('Сборка Linux (Docker) завершена!');
        } else {
          ctx.log('❌ Для сборки под Linux из Windows нужен запущенный Docker Desktop или WSL2 с Flutter.\n');
          ctx.notify('Нужен Docker или WSL2 для сборки под Linux', true);
        }
        return { refresh: true };
      }

      const args = platform === 'web' ? ['build', 'web', '--release'] : ['build', 'windows', mode];
      const code = await ctx.runShell(sdk, args, project.fullPath);
      if (code === 0) ctx.notify(`Сборка (${platform}) завершена!`);
      return { refresh: true };
    },

    async run(project, payload, ctx) {
      const sdk = ctx.globalConfig.sdkPath;
      const dartExe = path.join(path.dirname(sdk), 'dart.exe');

      if (payload.mode === 'web') {
        const webDir = path.join(project.fullPath, 'build', 'web');
        if (!fs.existsSync(webDir)) return ctx.notify('Сначала выполните «Сборка Web»!', true);
        ctx.runInTerminal('Web: ' + project.folderName, `Start-Process "http://localhost:8080"; & "${dartExe}" pub global activate dhttpd; & "${dartExe}" pub global run dhttpd --port 8080`, webDir);
      } else if (payload.mode === 'debug') {
        ctx.runInTerminal('Debug: ' + project.folderName, `& "${sdk}" run -d windows`, project.fullPath);
      } else {
        const exePath = path.join(project.fullPath, 'build', 'windows', 'x64', 'runner', 'Release', project.pkgName + '.exe');
        if (fs.existsSync(exePath)) ctx.spawnDetached(exePath, [], path.dirname(exePath));
        else ctx.notify('Release .exe не найден!', true);
      }
    }
  }
};
