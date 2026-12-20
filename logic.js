const fs = require('fs');
const path = require('path');

const ProjectTemplates = Object.freeze({
  CONSOLE: { cliKey: 'console', displayName: 'Консольное приложение', description: 'Базовое консольное приложение .NET (CLI / фоновые утилиты).' },
  WEBAPI: { cliKey: 'webapi', displayName: 'ASP.NET Core Web API', description: 'REST API сервис с контроллерами или Minimal API и OpenAPI/Swagger.' },
  WINFORMS: { cliKey: 'winforms', displayName: 'Windows Forms (WinForms)', description: 'Классическое десктопное приложение Windows с визуальным конструктором форм.' },
  WPF: { cliKey: 'wpf', displayName: 'WPF Приложение', description: 'Десктопное приложение Windows Presentation Foundation на XAML.' },
  CLASSLIB: { cliKey: 'classlib', displayName: 'Библиотека классов (DLL)', description: 'Переиспользуемая библиотека классов для подключения к другим проектам.' },
  WORKER: { cliKey: 'worker', displayName: 'Worker Service (Служба)', description: 'Фоновая служба Windows Service или Linux systemd daemon.' },
  BLAZOR: { cliKey: 'blazor', displayName: 'Blazor Web App', description: 'Интерактивное веб-приложение на C# без написания JavaScript.' },
  UNOAPP: { cliKey: 'unoapp', displayName: 'Uno Platform App (C# Markup / Desktop)', description: 'Кроссплатформенное приложение (Windows, Linux, macOS) на чистом C# без XAML.' },
  MSTEST: { cliKey: 'xunit', displayName: 'Проект тестов (xUnit)', description: 'Проект для написания модульных автотестов на базе xUnit.' }
});

module.exports = {
  async onLoad(ctx) {
    return {
      defaultDir: ctx.activeCategoryPath || 'H:\\projects\\csharp',
      templates: Object.values(ProjectTemplates)
    };
  },

  async onDestroy(ctx) { },

  actions: {
    async browseDir(payload, ctx) {
      const folder = await ctx.pickFolder();
      return { event: 'dirPicked', data: folder };
    },

    async checkSdks(payload, ctx) {
      ctx.clearLog();
      ctx.log('Проверка установленных версий .NET SDK...\n');
      await ctx.runShell('dotnet', ['--list-sdks'], 'C:\\');
    },

    async create(payload, ctx) {
      if (!payload.rootPath || !payload.name) {
        ctx.notify('Укажите корневую папку и имя решения!', true);
        return;
      }

      const isUno = payload.templateKey === 'unoapp';
      const targetRoot = payload.wrapSln ? path.join(payload.rootPath, payload.name) : payload.rootPath;

      if (isUno && targetRoot.includes('#')) {
        ctx.notify('Путь для Uno Platform не должен содержать символ "#" (например, используйте папку csharp вместо c#).', true);
        return;
      }

      ctx.clearLog();
      fs.mkdirSync(targetRoot, { recursive: true });

      if (payload.wrapSln && !isUno) {
        ctx.log(`=== Создание решения ${payload.name}.sln ===\n`);
        const slnCode = await ctx.runShell('dotnet', ['new', 'sln', '-n', payload.name], targetRoot);
        if (slnCode !== 0) {
          ctx.notify('Ошибка создания .sln. Проверьте, установлен ли dotnet CLI.', true);
          return;
        }
      }

      ctx.log(`\n=== Создание проекта [${payload.templateKey}] (${payload.framework}) ===\n`);
      let mainArgs;
      let createWorkDir = targetRoot;

      if (isUno) {
        createWorkDir = payload.rootPath;
        const isLegacyNet = payload.framework === 'net8.0' || payload.framework === 'net9.0';
        const requiredTemplatePkg = isLegacyNet ? 'Uno.Templates::5.6.45' : 'Uno.Templates';

        ctx.log(`Подготовка официального шаблона ${requiredTemplatePkg}...\n`);
        const installCode = await ctx.runShell('dotnet', ['new', 'install', requiredTemplatePkg, '--force'], createWorkDir);
        if (installCode !== 0 && installCode !== 106) {
          ctx.notify(`Не удалось подготовить ${requiredTemplatePkg}. Проверьте подключение к NuGet.`, true);
          return;
        }

        mainArgs = [
          'new', 'unoapp',
          '-n', payload.name,
          '-platforms', 'desktop',
          '-markup', 'csharp',
          '-theme', 'material',
          '-tfm', payload.framework,
          '--no-update-check',
          '--force'
        ];
      } else {
        mainArgs = ['new', payload.templateKey, '-n', payload.name, '-f', payload.framework];
      }

      const mainCode = await ctx.runShell('dotnet', mainArgs, createWorkDir);
      if (mainCode !== 0) {
        ctx.notify(`Не удалось создать проект (${payload.framework}). Проверьте установленные SDK.`, true);
        return;
      }

      const slnDir = isUno ? path.join(payload.rootPath, payload.name) : targetRoot;
            // Автоматически фиксируем нужный .NET SDK в global.json для net8.0 / net9.0
      if (isUno && (payload.framework === 'net8.0' || payload.framework === 'net9.0')) {
        const globalJsonPath = path.join(slnDir, 'global.json');
        let gJson = {};
        if (fs.existsSync(globalJsonPath)) {
          try { gJson = JSON.parse(fs.readFileSync(globalJsonPath, 'utf8')); } catch {}
        }
        gJson.sdk = {
          version: payload.framework === 'net8.0' ? '8.0.416' : '9.0.311',
          rollForward: 'latestFeature'
        };
        gJson['msbuild-sdks'] = {
          ...(gJson['msbuild-sdks'] || {}),
          'Uno.Sdk': '5.6.45'
        };
        fs.writeFileSync(globalJsonPath, JSON.stringify(gJson, null, 2), 'utf8');
      }

      // Для .NET 11+ отключаем требование Intel CET на уровне проекта, чтобы компиляция проходила на любой сборке Windows
      if (isUno && payload.framework === 'net11.0') {
        const mainCsproj = path.join(slnDir, payload.name, `${payload.name}.csproj`);
        if (fs.existsSync(mainCsproj)) {
          let xml = fs.readFileSync(mainCsproj, 'utf8');
          if (!xml.includes('<CetCompat>')) {
            xml = xml.replace('</PropertyGroup>', '    <CetCompat>false</CetCompat>\n  </PropertyGroup>');
            fs.writeFileSync(mainCsproj, xml, 'utf8');
          }
        }
      }

      if (payload.wrapSln && !isUno) {
        await ctx.runShell('dotnet', ['sln', 'add', payload.name], slnDir);
      }

      if ((payload.wrapSln || isUno) && payload.addCoreLib) {
        const coreName = `${payload.name}.Core`;
        ctx.log(`\n=== Добавление библиотеки ${coreName} ===\n`);
        await ctx.runShell('dotnet', ['new', 'classlib', '-n', coreName, '-f', payload.framework], slnDir);
        await ctx.runShell('dotnet', ['sln', 'add', coreName], slnDir);
        await ctx.runShell('dotnet', ['add', payload.name, 'reference', coreName], slnDir);
      }

      if ((payload.wrapSln || isUno) && payload.addTests) {
        const testName = `${payload.name}.Tests`;
        ctx.log(`\n=== Добавление тестов ${testName} ===\n`);
        await ctx.runShell('dotnet', ['new', 'xunit', '-n', testName, '-f', payload.framework], slnDir);
        await ctx.runShell('dotnet', ['sln', 'add', testName], slnDir);
        await ctx.runShell('dotnet', ['add', testName, 'reference', payload.name], slnDir);
      }

      if (payload.addGitignore) {
        await ctx.runShell('dotnet', ['new', 'gitignore'], slnDir);
      }

      const finalProjectDir = (payload.wrapSln || isUno) ? slnDir : path.join(targetRoot, payload.name);
      ctx.registerCreatedProject(finalProjectDir);
      ctx.notify(`C# решение "${payload.name}" (${payload.framework}) успешно создано!`);
    }
  },

  detect(projectDir) {
    const files = fs.readdirSync(projectDir);
    const slnFile = files.find(f => f.endsWith('.sln'));
    let csprojFile = files.find(f => f.endsWith('.csproj'));

    if (!csprojFile && slnFile) {
      const subDir = path.join(projectDir, path.basename(slnFile, '.sln'));
      if (fs.existsSync(subDir) && fs.statSync(subDir).isDirectory()) {
        const subCsproj = fs.readdirSync(subDir).find(f => f.endsWith('.csproj'));
        if (subCsproj) csprojFile = path.join(path.basename(slnFile, '.sln'), subCsproj);
      }
    }

    if (!slnFile && !csprojFile) return null;

    let tfm = '.NET';
    let version = '1.0.0';
    let isUno = false;

    if (csprojFile) {
      const xml = fs.readFileSync(path.join(projectDir, csprojFile), 'utf8');
      const tfmMatch = xml.match(/<TargetFrameworks?>(.+?)<\/TargetFrameworks?>/i);
      const verMatch = xml.match(/<Version>(.+?)<\/Version>/i);
      if (tfmMatch) tfm = tfmMatch[1].split(';')[0].trim();
      if (verMatch) version = verMatch[1];
      if (/Uno\.Sdk|Uno\.WinUI/i.test(xml)) isUno = true;
    }

    return {
      pkgName: slnFile ? path.basename(slnFile, '.sln') : path.basename(csprojFile, '.csproj'),
      version,
      description: isUno ? 'Uno Platform (C# / Desktop) проект' : 'C# (.NET) проект',
      badgeText: `${isUno ? 'Uno • ' : ''}${tfm}${slnFile ? ' • .sln' : ' • .csproj'}`,
      meta: { slnFile, csprojFile, isUno, tfm }
    };
  },

  manageActions: {
    async build(project, payload, ctx) {
      ctx.clearLog();
      const code = await ctx.runShell('dotnet', ['build', '-c', payload.config || 'Debug', '--no-build-server'], project.fullPath);
      if (code === 0) ctx.notify(`Сборка .NET (${payload.config}) завершена!`);
    },
    async publish(project, payload, ctx) {
      ctx.clearLog();
      const target = project.meta.csprojFile || project.fullPath;
      const args = ['publish', target, '-c', 'Release', '-r', 'win-x64', '--self-contained', 'false', '-o', './publish_release', '--no-build-server'];
      if (project.meta.isUno && project.meta.tfm) args.push('-f', project.meta.tfm);
      const code = await ctx.runShell('dotnet', args, project.fullPath);
      if (code === 0) ctx.notify('Публикация в папку publish_release завершена!');
    },
    async run(project, payload, ctx) {
      const runTarget = project.meta.csprojFile ? `--project "${project.meta.csprojFile}"` : '';
      const tfmFlag = (project.meta.isUno && project.meta.tfm) ? `-f ${project.meta.tfm}` : '';
      ctx.runInTerminal('Run: ' + project.pkgName, `dotnet run ${runTarget} ${tfmFlag} --no-build-server`, project.fullPath);
    },
    async test(project, payload, ctx) {
      ctx.clearLog();
      await ctx.runShell('dotnet', ['test', '--no-build-server'], project.fullPath);
    }
  }

};
