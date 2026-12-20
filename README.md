🚀 VSCodium Solution Manager

Модульный менеджер проектов и генератор решений для VSCodium и VS Code, вдохновлённый Solution Explorer из Visual Studio. Позволяет организовывать проекты по категориям, хранить визуальные превью и описания, собирать релизы в один клик и подключать кастомные генераторы проектов прямо из GitHub.

✨ Основные возможности

• Категории проектов: вертикальная панель вкладок с пользовательскими иконками и привязкой к разным директориям на диске (настраивается в стиле Unity Inspector).
• Визуальная витрина проекта (_info):
	• Крупная обложка проекта и галерея скриншотов (хранятся рядом в папке <project>_info/).
	• Полноэкранный просмотр (Full-режим) с масштабированием колесом мыши и перетаскиванием.
	• Встроенный редактор многострочного описания (синхронизируется с pubspec.yaml).
• Сборка и запуск в один клик:
	• Прямая сборка и запуск Windows (Debug / Release .exe) и Web (с локальным HTTP-сервером).
	• Интеллектуальная диагностика и кросс-сборка под Linux через WSL2 или Docker.
• Плагинная система генерации проектов:
	• Вкладка создания проектов полностью модульная — каждый стек (Flutter, C#, расширения VSCodium и др.) имеет свой уникальный HTML-интерфейс и серверную логику на Node.js.
	• Встроенный загрузчик модулей из веток этого репозитория в один клик.

📦 Установка


Из готового релиза (.vsix)

1. Скачайте актуальный файл fluttersolution-x.x.x.vsix из раздела Releases (или соберите из исходников).
2. Установите через терминал:
```bash
codium --install-extension fluttersolution-0.0.1.vsix
```
(или через меню расширений в VSCodium: ... → Install from VSIX...).

Сборка из исходников

```bash
git clone https://github.com/SkyClerik/vscodium-solution-manager.git
cd vscodium-solution-manager
npm install
npx @vscode/vsce package --allow-missing-repository
codium --install-extension fluttersolution-0.0.1.vsix --force
```

🧩 Контракт модулей (Создание своих генераторов)

Любой пользователь может создать собственный генератор проектов без пересборки самого расширения. Для этого достаточно создать подпапку в директории generators/ (открывается кнопкой «📂 Папка модулей» в интерфейсе).

Структура папки модуля

Показать код
Скачать диаграмму в формате SVG

1. manifest.json

Описывает отображение модуля в левом списке:
```json
{
  "id": "my_custom_module",
  "name": "Мой генератор",
  "description": "Краткое описание шаблона",
  "icon": "icon.webp"
}
```

2. view.html

Любая HTML-разметка и встроенный <script>. Для вызова серверных действий используется глобальный мост callModule(action, payload):
```html
<h2>Создание проекта</h2>
<input type="text" id="projName" value="my_app">
<button onclick="callModule('create', { name: document.getElementById('projName').value })">
  Создать
</button>

<script>
  // Вызывается автоматически при открытии вкладки модуля
  window.onModuleLoad = (data) => {
    console.log('Данные инициализации:', data);
  };

  // Принимает ответы от методов из logic.js
  window.onModuleEvent = (event, data) => {
    if (event === 'customEvent') alert(data);
  };
</script>
```

3. logic.js

Экспортирует хуки жизненного цикла (onLoad, onDestroy) и объект обработчиков actions:
```javascript
module.exports = {
  // Срабатывает при выборе вкладки модуля
  async onLoad(ctx) {
    return { defaultDir: ctx.activeCategoryPath };
  },

  // Срабатывает при уходе со вкладки модуля
  async onDestroy(ctx) {
    // Освобождение ресурсов
  },

  // Обработчики кнопок из view.html
  actions: {
    async create(payload, ctx) {
      ctx.clearLog();
      ctx.log('Запуск генерации ' + payload.name + '...\n');

      const code = await ctx.runShell('echo', ['Hello', payload.name], ctx.activeCategoryPath);
      if (code === 0) {
        ctx.notify('Проект успешно создан!');
      }
    }
  }
};
```

Доступное API контекста (ctx)

В каждый метод logic.js передаётся объект ctx со следующими инструментами:

Метод / Свойство	Описание
ctx.globalConfig
	Объект глобальных настроек расширения (sdkPath, autoOpen и др.).
ctx.activeCategoryPath
	Путь к папке текущей активной категории проектов.
ctx.log(text)
	Вывод текста в консоль логов расширения.
ctx.clearLog()
	Очистка консоли логов.
ctx.runShell(exe, args, cwd)
	Асинхронный запуск CLI-команды с потоковым выводом в консоль (возвращает код завершения).
ctx.pickFolder()
	Открывает системный диалог выбора папки (Promise<string | null>).
ctx.pickFile(filters)
	Открывает системный диалог выбора файла (Promise<string | null>).
ctx.notify(text, isError)
	Показывает всплывающее уведомление в VSCodium.
ctx.registerCreatedProject(path)
	Создаёт структуру _info для нового проекта и обновляет список в менеджере.


🌐 Публикация модулей в репозиторий

Каждый официальный модуль хранится в отдельной ветке этого репозитория (flutter, vscode_ext и др.), а файл modules-registry.json в ветке main содержит актуальный каталог для встроенного загрузчика.