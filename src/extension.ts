import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';
import { buildForLinux } from './linuxBuilder.js';
import { loadGeneratorPlugins, createModuleContext } from './generatorContract.js';
import * as https from 'https';

const MODULES_REGISTRY_URL = 'https://raw.githubusercontent.com/SkyClerik/vscodium-solution-manager/refs/heads/main/modules-registry.json';

interface Category {
    id: string;
    name: string;
    path: string;
    iconFile: string;
    iconSourcePath?: string;
}

interface AppConfig {
    sdkPath: string;
    autoOpen: boolean;
    categories: Category[];
}

export function activate(context: vscode.ExtensionContext) {
    let currentPanel: vscode.WebviewPanel | undefined = undefined;

    const storageDir = context.globalStorageUri.fsPath;
    const configFilePath = path.join(storageDir, 'config.json');
    const catIconsDir = path.join(storageDir, 'category_icons');
    const generatorsDir = path.join(storageDir, 'generators');

    function loadConfig(): AppConfig {
        fs.mkdirSync(catIconsDir, { recursive: true });
        fs.mkdirSync(generatorsDir, { recursive: true });
        if (fs.existsSync(configFilePath)) {
            try {
                return JSON.parse(fs.readFileSync(configFilePath, 'utf8'));
            } catch { }
        }
        const defaultCfg: AppConfig = {
            sdkPath: 'D:\\Programs\\Flutter\\flutter\\bin\\flutter.bat',
            autoOpen: true,
            categories: [
                { id: 'cat_1', name: 'Flutter', path: 'H:\\Dart', iconFile: '', iconSourcePath: '' }
            ]
        };
        fs.writeFileSync(configFilePath, JSON.stringify(defaultCfg, null, 2), 'utf8');
        return defaultCfg;
    }

    function saveConfig(cfg: AppConfig) {
        fs.mkdirSync(storageDir, { recursive: true });
        fs.writeFileSync(configFilePath, JSON.stringify(cfg, null, 2), 'utf8');
    }

    const disposable = vscode.commands.registerCommand('fluttersolution.openManager', () => {
        if (currentPanel) {
            currentPanel.reveal(vscode.ViewColumn.One);
            return;
        }

        const cfg = loadConfig();
        const roots = [
            vscode.Uri.file(path.join(context.extensionPath, 'media')),
            vscode.Uri.file(storageDir)
        ];
        for (const c of cfg.categories) {
            if (c.path && fs.existsSync(c.path)) roots.push(vscode.Uri.file(c.path));
        }

        currentPanel = vscode.window.createWebviewPanel(
            'flutterSolutionManager',
            'Flutter Solution Manager',
            vscode.ViewColumn.One,
            { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: roots }
        );

        const htmlPath = path.join(context.extensionPath, 'media', 'index.html');
        const styleUri = currentPanel.webview.asWebviewUri(vscode.Uri.file(path.join(context.extensionPath, 'media', 'style.css')));
        const scriptUri = currentPanel.webview.asWebviewUri(vscode.Uri.file(path.join(context.extensionPath, 'media', 'app.js')));

        currentPanel.webview.html = fs.readFileSync(htmlPath, 'utf8')
            .replace('{{STYLE_URI}}', styleUri.toString())
            .replace('{{SCRIPT_URI}}', scriptUri.toString());

        const sendFullState = (activeCatId?: string) => {
            const currentCfg = loadConfig();
            const catsWithUri = currentCfg.categories.map(c => ({
                ...c,
                iconSourcePath: c.iconSourcePath || '',
                iconUri: c.iconFile && fs.existsSync(path.join(catIconsDir, c.iconFile))
                    ? currentPanel!.webview.asWebviewUri(vscode.Uri.file(path.join(catIconsDir, c.iconFile))).toString()
                    : ''
            }));
            const targetCat = catsWithUri.find(c => c.id === activeCatId) || catsWithUri[0];
            const loadedPlugins = loadGeneratorPlugins(generatorsDir, currentPanel!.webview);
            const projects = targetCat ? scanProjects(targetCat.path, currentPanel!.webview, loadedPlugins) : [];

            const pluginsForUi = loadedPlugins.map(p => ({
                id: p.id,
                name: p.name,
                description: p.description,
                iconUri: p.iconUri,
                htmlContent: p.htmlContent,
                manageHtml: p.manageHtml
            }));

            currentPanel?.webview.postMessage({
                command: 'stateUpdated',
                config: { ...currentCfg, categories: catsWithUri },
                activeCategoryId: targetCat ? targetCat.id : null,
                projects,
                generators: pluginsForUi
            });
        };


        currentPanel.webview.onDidReceiveMessage(async (message) => {
            const currentCfg = loadConfig();

            switch (message.command) {
                case 'getInitialData':
                    sendFullState();
                    break;

                case 'selectCategory':
                    sendFullState(message.categoryId);
                    break;

                case 'saveAllSettings': {
                    const allowedExts = ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif'];
                    for (const cat of message.categories as Category[]) {
                        const cleanPath = (cat.iconSourcePath || '').trim().replace(/^["']|["']$/g, '');
                        if (cleanPath && fs.existsSync(cleanPath) && fs.statSync(cleanPath).isFile() && allowedExts.includes(path.extname(cleanPath).toLowerCase())) {
                            const fileName = cat.id + '_' + path.basename(cleanPath);
                            fs.copyFileSync(cleanPath, path.join(catIconsDir, fileName));
                            cat.iconFile = fileName;
                            cat.iconSourcePath = cleanPath;
                        }
                    }
                    currentCfg.sdkPath = message.sdkPath;
                    currentCfg.autoOpen = message.autoOpen;
                    currentCfg.categories = message.categories;
                    saveConfig(currentCfg);
                    vscode.window.showInformationMessage('Настройки и категории сохранены!');
                    sendFullState(message.activeCategoryId);
                    break;
                }

                case 'openConfigFolder':
                    fs.mkdirSync(storageDir, { recursive: true });
                    spawn('explorer.exe', [storageDir]);
                    break;

                // case 'openGeneratorsFolder':
                //     fs.mkdirSync(generatorsDir, { recursive: true });
                //     vscode.env.openExternal(vscode.Uri.file(generatorsDir));
                //     break;

                case 'openGeneratorsFolder': {
                    fs.mkdirSync(generatorsDir, { recursive: true });
                    const { exec } = require('child_process');
                    if (process.platform === 'win32') {
                        exec(`rundll32 url.dll,FileProtocolHandler "${generatorsDir}"`);
                    } else if (process.platform === 'darwin') {
                        exec(`open "${generatorsDir}"`);
                    } else {
                        exec(`xdg-open "${generatorsDir}"`);
                    }
                    break;
                }

                case 'pickCategoryIcon': {
                    if (message.categories) currentCfg.categories = message.categories;
                    const uris = await vscode.window.showOpenDialog({
                        canSelectFiles: true,
                        canSelectMany: false,
                        filters: { 'Images': ['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif'] }
                    });
                    if (uris && uris[0]) {
                        const srcPath = uris[0].fsPath;
                        const fileName = message.categoryId + '_' + path.basename(srcPath);
                        fs.copyFileSync(srcPath, path.join(catIconsDir, fileName));
                        const cat = currentCfg.categories.find(c => c.id === message.categoryId);
                        if (cat) {
                            cat.iconFile = fileName;
                            cat.iconSourcePath = srcPath;
                            saveConfig(currentCfg);
                        }
                        sendFullState(message.activeCategoryId);
                    }
                    break;
                }

                case 'setCategoryIconPath': {
                    if (message.categories) currentCfg.categories = message.categories;
                    const cleanPath = (message.rawPath || '').trim().replace(/^["']|["']$/g, '');
                    const allowedExts = ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif'];
                    const isValid = cleanPath !== '' &&
                        fs.existsSync(cleanPath) &&
                        fs.statSync(cleanPath).isFile() &&
                        allowedExts.includes(path.extname(cleanPath).toLowerCase());

                    if (!isValid) {
                        currentPanel?.webview.postMessage({
                            command: 'iconPathValidated',
                            categoryId: message.categoryId,
                            valid: false
                        });
                        break;
                    }

                    const fileName = message.categoryId + '_' + path.basename(cleanPath);
                    fs.copyFileSync(cleanPath, path.join(catIconsDir, fileName));
                    const cat = currentCfg.categories.find(c => c.id === message.categoryId);
                    if (cat) {
                        cat.iconFile = fileName;
                        cat.iconSourcePath = cleanPath;
                        saveConfig(currentCfg);
                    }
                    sendFullState(message.activeCategoryId);
                    break;
                }

                case 'pickFolder': {
                    const uris = await vscode.window.showOpenDialog({
                        canSelectFolders: true,
                        canSelectFiles: false
                    });
                    if (uris && uris[0]) {
                        currentPanel?.webview.postMessage({
                            command: 'folderPicked',
                            target: message.target,
                            index: message.index,
                            path: uris[0].fsPath
                        });
                    }
                    break;
                }

                case 'moduleLifecycle': {
                    const plugin = loadGeneratorPlugins(generatorsDir, currentPanel!.webview).find(p => p.id === message.moduleId);
                    if (!plugin) break;
                    const activeCat = currentCfg.categories.find(c => c.id === message.activeCategoryId);
                    const ctx = createModuleContext(currentCfg, activeCat?.path || '', currentPanel, (createdPath) => {
                        sendFullState(message.activeCategoryId);
                        if (currentCfg.autoOpen) {
                            vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(createdPath), true);
                        }
                    });

                    if (message.hook === 'onLoad' && plugin.onLoad) {
                        const res = await plugin.onLoad(ctx);
                        currentPanel?.webview.postMessage({ command: 'moduleLoaded', moduleId: plugin.id, data: res });
                    } else if (message.hook === 'onDestroy' && plugin.onDestroy) {
                        await plugin.onDestroy(ctx);
                    }
                    break;
                }

                case 'moduleAction': {
                    const plugin = loadGeneratorPlugins(generatorsDir, currentPanel!.webview).find(p => p.id === message.moduleId);
                    if (!plugin || !plugin.actions[message.action]) break;
                    const activeCat = currentCfg.categories.find(c => c.id === message.activeCategoryId);
                    const ctx = createModuleContext(currentCfg, activeCat?.path || '', currentPanel, (createdPath) => {
                        sendFullState(message.activeCategoryId);
                        if (currentCfg.autoOpen) {
                            vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(createdPath), true);
                        }
                    });

                    const result = await plugin.actions[message.action](message.payload, ctx);
                    if (result && result.event) {
                        currentPanel?.webview.postMessage({
                            command: 'moduleEvent',
                            moduleId: plugin.id,
                            event: result.event,
                            data: result.data
                        });
                    }
                    break;
                }

                case 'uploadMedia': {
                    const isIcon = message.mediaType === 'icon';
                    const uris = await vscode.window.showOpenDialog({
                        canSelectFiles: true,
                        canSelectMany: !isIcon,
                        filters: { 'Images': ['png', 'jpg', 'jpeg', 'webp', 'gif'] }
                    });
                    if (uris && uris.length > 0) {
                        const targetSubDir = path.join(message.projectPath + '_info', isIcon ? 'icon' : 'screenshots');
                        fs.mkdirSync(targetSubDir, { recursive: true });
                        if (isIcon) {
                            for (const f of fs.readdirSync(targetSubDir)) fs.unlinkSync(path.join(targetSubDir, f));
                        }
                        for (const uri of uris) fs.copyFileSync(uri.fsPath, path.join(targetSubDir, path.basename(uri.fsPath)));
                        sendFullState(message.activeCategoryId);
                    }
                    break;
                }

                case 'deleteScreenshot': {
                    const filePath = path.join(message.projectPath + '_info', 'screenshots', message.fileName);
                    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
                    sendFullState(message.activeCategoryId);
                    break;
                }

                case 'updateDescription': {
                    const loadedPlugins = loadGeneratorPlugins(generatorsDir, currentPanel!.webview);
                    const plugin = loadedPlugins.find(p => p.id === message.moduleId);
                    let saved = false;
                    if (plugin && plugin.updateDescription) {
                        saved = plugin.updateDescription(message.projectPath, message.description);
                    }
                    // Запасной вариант: сохраняем описание в _info/description.txt, если модуль не переопределил метод
                    if (!saved) {
                        const infoDir = message.projectPath + '_info';
                        fs.mkdirSync(infoDir, { recursive: true });
                        fs.writeFileSync(path.join(infoDir, 'description.txt'), message.description || '', 'utf8');
                    }
                    sendFullState(message.activeCategoryId);
                    break;
                }

                case 'manageAction': {
                    const loadedPlugins = loadGeneratorPlugins(generatorsDir, currentPanel!.webview);
                    const plugin = loadedPlugins.find(p => p.id === message.moduleId);
                    if (!plugin || !plugin.manageActions[message.action]) break;

                    const activeCat = currentCfg.categories.find(c => c.id === message.activeCategoryId);
                    const ctx = createModuleContext(currentCfg, activeCat?.path || '', currentPanel, () => {
                        sendFullState(message.activeCategoryId);
                    });

                    const result = await plugin.manageActions[message.action](message.project, message.payload, ctx);
                    if (result && result.refresh) {
                        sendFullState(message.activeCategoryId);
                    }
                    if (result && result.event) {
                        currentPanel?.webview.postMessage({
                            command: 'manageEvent',
                            moduleId: plugin.id,
                            event: result.event,
                            data: result.data
                        });
                    }
                    break;
                }

                case 'buildProject': {
                    const platform = message.platform || 'windows';
                    const mode = message.mode === 'release' ? '--release' : '--debug';
                    if (platform === 'linux') {
                        await buildForLinux(message.projectPath, currentCfg.sdkPath, currentPanel, runCommandWithLogs);
                        break;
                    }
                    const args = platform === 'web' ? ['build', 'web', '--release'] : ['build', 'windows', mode];
                    runCommandWithLogs(currentCfg.sdkPath, args, message.projectPath, currentPanel, (code) => {
                        if (code === 0) vscode.window.showInformationMessage('Сборка (' + platform + ') завершена!');
                    });
                    break;
                }

                case 'runProject': {
                    const dartExe = path.join(path.dirname(currentCfg.sdkPath), 'dart.exe');
                    if (message.mode === 'web') {
                        const webDir = path.join(message.projectPath, 'build', 'web');
                        if (!fs.existsSync(webDir)) {
                            vscode.window.showErrorMessage('Сначала выполните «Сборка Web»!');
                            break;
                        }
                        const term = vscode.window.createTerminal('Web: ' + message.projectName);
                        term.show();
                        term.sendText('cd "' + webDir + '"; Start-Process "http://localhost:8080"; & "' + dartExe + '" pub global activate dhttpd; & "' + dartExe + '" pub global run dhttpd --port 8080');
                    } else if (message.mode === 'debug') {
                        const term = vscode.window.createTerminal('Debug: ' + message.projectName);
                        term.show();
                        term.sendText('cd "' + message.projectPath + '"; & "' + currentCfg.sdkPath + '" run -d windows');
                    } else {
                        const exePath = path.join(message.projectPath, 'build', 'windows', 'x64', 'runner', 'Release', message.pkgName + '.exe');
                        if (fs.existsSync(exePath)) {
                            spawn(exePath, [], { detached: true, cwd: path.dirname(exePath) }).unref();
                        } else {
                            vscode.window.showErrorMessage('Release .exe не найден!');
                        }
                    }
                    break;
                }

                case 'openInCode':
                    vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(message.projectPath), true);
                    break;

                case 'fetchGithubRegistry': {
                    try {
                        const jsonText = await downloadText(MODULES_REGISTRY_URL);
                        const registry = JSON.parse(jsonText);
                        const installedIds = loadGeneratorPlugins(generatorsDir, currentPanel!.webview).map(p => p.id);
                        currentPanel?.webview.postMessage({
                            command: 'githubRegistryLoaded',
                            modules: registry.modules || [],
                            installedIds
                        });
                    } catch (err: any) {
                        currentPanel?.webview.postMessage({
                            command: 'githubRegistryError',
                            error: 'Нет подключения к интернету или репозиторий недоступен (' + err.message + ')'
                        });
                    }
                    break;
                }

                case 'installGithubModule': {
                    const { id, branch, zipUrl } = message;
                    const tmpZip = path.join(storageDir, `tmp_${id}.zip`);
                    const tmpExtract = path.join(storageDir, `tmp_extract_${id}`);
                    const targetModDir = path.join(generatorsDir, id);

                    try {
                        vscode.window.showInformationMessage(`Скачиваю модуль "${id}" с GitHub...`);
                        await downloadFile(zipUrl, tmpZip);

                        if (fs.existsSync(tmpExtract)) fs.rmSync(tmpExtract, { recursive: true, force: true });
                        fs.mkdirSync(tmpExtract, { recursive: true });

                        // Распаковываем стандартным PowerShell Expand-Archive
                        await new Promise<void>((resolve, reject) => {
                            const ps = spawn('powershell', [
                                '-NoProfile', '-Command',
                                `Expand-Archive -Path "${tmpZip}" -DestinationPath "${tmpExtract}" -Force`
                            ]);
                            ps.on('close', code => code === 0 ? resolve() : reject(new Error('Ошибка распаковки архива')));
                        });

                        // GitHub кладёт файлы во вложенную папку <repo>-<branch>
                        const innerFolders = fs.readdirSync(tmpExtract, { withFileTypes: true }).filter(d => d.isDirectory());
                        const sourceContentDir = innerFolders.length > 0 ? path.join(tmpExtract, innerFolders[0].name) : tmpExtract;

                        if (fs.existsSync(targetModDir)) fs.rmSync(targetModDir, { recursive: true, force: true });
                        fs.cpSync(sourceContentDir, targetModDir, { recursive: true });

                        // Удаляем временный zip и папку распаковки
                        if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
                        if (fs.existsSync(tmpExtract)) fs.rmSync(tmpExtract, { recursive: true, force: true });

                        vscode.window.showInformationMessage(`Модуль "${id}" успешно установлен!`);
                        sendFullState(message.activeCategoryId);
                        currentPanel?.webview.postMessage({ command: 'githubModuleInstalled', id });
                    } catch (err: any) {
                        vscode.window.showErrorMessage(`Ошибка установки модуля "${id}": ` + err.message);
                    }
                    break;
                }

                case 'deleteProject': {
                    const ans = await vscode.window.showWarningMessage(
                        'Удалить проект "' + message.projectName + '" навсегда?',
                        { modal: true },
                        'Удалить'
                    );
                    if (ans === 'Удалить') {
                        fs.rmSync(message.projectPath, { recursive: true, force: true });
                        const infoPath = message.projectPath + '_info';
                        if (fs.existsSync(infoPath)) fs.rmSync(infoPath, { recursive: true, force: true });
                        sendFullState(message.activeCategoryId);
                    }
                    break;
                }
            }
        });

        currentPanel.onDidDispose(() => { currentPanel = undefined; }, null, context.subscriptions);
    });

    const treeProvider = vscode.window.registerTreeDataProvider('fluttersolution.launcherView', {
        getTreeItem: (el: vscode.TreeItem) => el,
        getChildren: () => {
            vscode.commands.executeCommand('fluttersolution.openManager');
            return [];
        }
    });

    context.subscriptions.push(disposable, treeProvider);
}

function scanProjects(rootDir: string, webview: vscode.Webview, plugins: ReturnType<typeof loadGeneratorPlugins>) {
    if (!rootDir || !fs.existsSync(rootDir)) return [];
    const entries = fs.readdirSync(rootDir, { withFileTypes: true });
    const projects: any[] = [];
    const imgExts = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];

    for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.endsWith('_info') || entry.name.startsWith('.')) continue;
        const fullPath = path.join(rootDir, entry.name);

        // Опрашиваем все установленные модули: чей detect вернёт объект — того и проект
        let detectedInfo = null;
        let ownerPlugin = null;
        for (const p of plugins) {
            if (p.detect) {
                const res = p.detect(fullPath);
                if (res) {
                    detectedInfo = res;
                    ownerPlugin = p;
                    break;
                }
            }
        }

        // Если ни один модуль не распознал папку — пропускаем её
        if (!detectedInfo || !ownerPlugin) continue;

        const infoDir = fullPath + '_info';
        const iconDir = path.join(infoDir, 'icon');
        const screenDir = path.join(infoDir, 'screenshots');
        fs.mkdirSync(iconDir, { recursive: true });
        fs.mkdirSync(screenDir, { recursive: true });

        // Если в _info/description.txt есть переопределённое описание — берём его
        const customDescPath = path.join(infoDir, 'description.txt');
        const finalDesc = fs.existsSync(customDescPath)
            ? fs.readFileSync(customDescPath, 'utf8').trim()
            : detectedInfo.description;

        let iconUri: string | null = null;
        const screenshots: { uri: string; name: string }[] = [];

        const iconFile = fs.readdirSync(iconDir).find(f => imgExts.includes(path.extname(f).toLowerCase()));
        if (iconFile) iconUri = webview.asWebviewUri(vscode.Uri.file(path.join(iconDir, iconFile))).toString();

        for (const f of fs.readdirSync(screenDir)) {
            if (imgExts.includes(path.extname(f).toLowerCase())) {
                screenshots.push({ uri: webview.asWebviewUri(vscode.Uri.file(path.join(screenDir, f))).toString(), name: f });
            }
        }

        projects.push({
            moduleId: ownerPlugin.id,
            moduleIconUri: ownerPlugin.iconUri,
            folderName: entry.name,
            pkgName: detectedInfo.pkgName,
            fullPath,
            description: finalDesc || 'Нет описания',
            version: detectedInfo.version || '1.0.0',
            badgeText: detectedInfo.badgeText || ownerPlugin.name,
            meta: detectedInfo.meta || {},
            iconUri,
            screenshots
        });
    }
    return projects;
}

function runCommandWithLogs(exe: string, args: string[], cwd: string, panel: vscode.WebviewPanel | undefined, onDone: (code: number | null) => void) {
    panel?.webview.postMessage({ command: 'logStart', text: '> ' + exe + ' ' + args.join(' ') + '\n' });
    const child = spawn(exe, args, { cwd, shell: true });
    child.stdout.on('data', (d) => panel?.webview.postMessage({ command: 'logAppend', text: d.toString() }));
    child.stderr.on('data', (d) => panel?.webview.postMessage({ command: 'logAppend', text: d.toString() }));
    child.on('close', (code) => {
        panel?.webview.postMessage({ command: 'logEnd', text: '\n--- Код завершения: ' + code + ' ---\n' });
        onDone(code);
    });
}

function downloadText(url: string): Promise<string> {
    return new Promise((resolve, reject) => {
        https.get(url, { headers: { 'User-Agent': 'VSCodium-Solution-Manager' } }, (res) => {
            if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                return resolve(downloadText(res.headers.location));
            }
            if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve(data));
        }).on('error', reject);
    });
}

function downloadFile(url: string, destPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
        https.get(url, { headers: { 'User-Agent': 'VSCodium-Solution-Manager' } }, (res) => {
            if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                return resolve(downloadFile(res.headers.location, destPath));
            }
            if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
            const file = fs.createWriteStream(destPath);
            res.pipe(file);
            file.on('finish', () => { file.close(); resolve(); });
        }).on('error', reject);
    });
}


export function deactivate() { }
