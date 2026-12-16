const fs = require('fs');
const path = require('path');

// Перечисление частых шаблонов .NET (аналог enum + TemplateInfo)
const ProjectTemplates = Object.freeze({
  CONSOLE: { cliKey: 'console', displayName: 'Консольное приложение', description: 'Базовое консольное приложение .NET (CLI / фоновые утилиты).' },
  WEBAPI: { cliKey: 'webapi', displayName: 'ASP.NET Core Web API', description: 'REST API сервис с контроллерами или Minimal API и OpenAPI/Swagger.' },
  WINFORMS: { cliKey: 'winforms', displayName: 'Windows Forms (WinForms)', description: 'Классическое десктопное приложение Windows с визуальным конструктором форм.' },
  WPF: { cliKey: 'wpf', displayName: 'WPF Приложение', description: 'Десктопное приложение Windows Presentation Foundation на XAML.' },
  CLASSLIB: { cliKey: 'classlib', displayName: 'Библиотека классов (DLL)', description: 'Переиспользуемая библиотека классов для подключения к другим проектам.' },
  WORKER: { cliKey: 'worker', displayName: 'Worker Service (Служба)', description: 'Фоновая служба Windows Service или Linux systemd daemon.' },
  BLAZOR: { cliKey: 'blazor', displayName: 'Blazor Web App', description: 'Интерактивное веб-приложение на C# без написания JavaScript.' },
  MSTEST: { cliKey: 'xunit', displayName: 'Проект тестов (xUnit)', description: 'Проект для написания модульных автотестов на базе xUnit.' }
});

module.exports = {
  async onLoad(ctx) {
    return {
      defaultDir: ctx.activeCategoryPath || 'H:\\CSharp',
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

      ctx.clearLog();
      const targetRoot = payload.wrapSln ? path.join(payload.rootPath, payload.name) : payload.rootPath;
      fs.mkdirSync(targetRoot, { recursive: true });

      if (payload.wrapSln) {
        ctx.log(`=== Создание решения ${payload.name}.sln ===\n`);
        const slnCode = await ctx.runShell('dotnet', ['new', 'sln', '-n', payload.name], targetRoot);
        if (slnCode !== 0) {
          ctx.notify('Ошибка создания .sln. Проверьте, установлен ли dotnet CLI.', true);
          return;
        }
      }

      // 1. Основной проект
      ctx.log(`\n=== Создание проекта [${payload.templateKey}] (${payload.framework}) ===\n`);
      const mainArgs = ['new', payload.templateKey, '-n', payload.name, '-f', payload.framework];
      const mainCode = await ctx.runShell('dotnet', mainArgs, targetRoot);
      if (mainCode !== 0) {
        ctx.notify(`Не удалось создать проект с фреймворком ${payload.framework}. Проверьте установленные SDK.`, true);
        return;
      }

      if (payload.wrapSln) {
        await ctx.runShell('dotnet', ['sln', 'add', payload.name], targetRoot);
      }

      // 2. Опционально: библиотека Core
      if (payload.wrapSln && payload.addCoreLib) {
        const coreName = `${payload.name}.Core`;
        ctx.log(`\n=== Добавление библиотеки ${coreName} ===\n`);
        await ctx.runShell('dotnet', ['new', 'classlib', '-n', coreName, '-f', payload.framework], targetRoot);
        await ctx.runShell('dotnet', ['sln', 'add', coreName], targetRoot);
        // Сразу привязываем ссылку на Core в основной проект
        await ctx.runShell('dotnet', ['add', payload.name, 'reference', coreName], targetRoot);
      }

      // 3. Опционально: тесты xUnit
      if (payload.wrapSln && payload.addTests) {
        const testName = `${payload.name}.Tests`;
        ctx.log(`\n=== Добавление тестов ${testName} ===\n`);
        await ctx.runShell('dotnet', ['new', 'xunit', '-n', testName, '-f', payload.framework], targetRoot);
        await ctx.runShell('dotnet', ['sln', 'add', testName], targetRoot);
        await ctx.runShell('dotnet', ['add', testName, 'reference', payload.name], targetRoot);
      }

      // 4. Опционально: стандартный .gitignore для .NET
      if (payload.addGitignore) {
        await ctx.runShell('dotnet', ['new', 'gitignore'], targetRoot);
      }

      const finalProjectDir = payload.wrapSln ? targetRoot : path.join(targetRoot, payload.name);
      ctx.registerCreatedProject(finalProjectDir);
      ctx.notify(`C# решение "${payload.name}" (${payload.framework}) успешно создано!`);
    }
  },

  // Распознавание .NET решений (.sln) и проектов (.csproj)
  detect(projectDir) {
    const files = fs.readdirSync(projectDir);
    const slnFile = files.find(f => f.endsWith('.sln'));
    let csprojFile = files.find(f => f.endsWith('.csproj'));

    // Если это папка решения, ищем главный .csproj в подпапке с тем же именем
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
    if (csprojFile) {
      const xml = fs.readFileSync(path.join(projectDir, csprojFile), 'utf8');
      const tfmMatch = xml.match(/<TargetFramework>(.+?)<\/TargetFramework>/i);
      const verMatch = xml.match(/<Version>(.+?)<\/Version>/i);
      if (tfmMatch) tfm = tfmMatch[1];
      if (verMatch) version = verMatch[1];
    }

    return {
      pkgName: slnFile ? path.basename(slnFile, '.sln') : path.basename(csprojFile, '.csproj'),
      version,
      description: 'C# (.NET) проект',
      badgeText: `${tfm}${slnFile ? ' • .sln' : ' • .csproj'}`,
      meta: { slnFile, csprojFile }
    };
  },

  manageActions: {
    async build(project, payload, ctx) {
      ctx.clearLog();
      const code = await ctx.runShell('dotnet', ['build', '-c', payload.config || 'Debug'], project.fullPath);
      if (code === 0) ctx.notify(`Сборка .NET (${payload.config}) завершена!`);
    },
    async publish(project, payload, ctx) {
      ctx.clearLog();
      const target = project.meta.csprojFile || project.fullPath;
      const code = await ctx.runShell('dotnet', ['publish', target, '-c', 'Release', '-r', 'win-x64', '--self-contained', 'false', '-o', './publish_release'], project.fullPath);
      if (code === 0) ctx.notify('Публикация в папку publish_release завершена!');
    },
    async run(project, payload, ctx) {
      const runTarget = project.meta.csprojFile ? `--project "${project.meta.csprojFile}"` : '';
      ctx.runInTerminal('Run: ' + project.pkgName, `dotnet run ${runTarget}`, project.fullPath);
    },
    async test(project, payload, ctx) {
      ctx.clearLog();
      await ctx.runShell('dotnet', ['test'], project.fullPath);
    }
  },

};