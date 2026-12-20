import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';

export interface DetectedProjectInfo {
    pkgName: string;
    version: string;
    description: string;
    badgeText?: string; // Например: "Flutter • Win, Web" или ".NET 8.0 • .sln"
    meta?: Record<string, any>; // Любые доп. данные для кнопок управления
}

export interface GeneratorContext {
    globalConfig: any;
    activeCategoryPath: string;
    log: (text: string) => void;
    clearLog: () => void;
    runShell: (exe: string, args: string[], cwd: string) => Promise<number>;
    runInTerminal: (title: string, commandText: string, cwd: string) => void;
    spawnDetached: (exe: string, args: string[], cwd: string) => void;
    pickFolder: () => Promise<string | null>;
    pickFile: (filters?: Record<string, string[]>) => Promise<string | null>;
    notify: (text: string, isError?: boolean) => void;
    registerCreatedProject: (projectFullPath: string) => void;
}

export interface GeneratorPlugin {
    id: string;
    name: string;
    description: string;
    iconUri: string;
    htmlContent: string;
    manageHtml: string;
    onLoad?: (ctx: GeneratorContext) => Promise<any>;
    onDestroy?: (ctx: GeneratorContext) => Promise<void>;
    actions: Record<string, (payload: any, ctx: GeneratorContext) => Promise<any>>;
    detect?: (projectDir: string) => DetectedProjectInfo | null;
    updateDescription?: (projectDir: string, newDesc: string) => boolean;
    manageActions: Record<string, (project: any, payload: any, ctx: GeneratorContext) => Promise<any>>;
}

export function loadGeneratorPlugins(generatorsDir: string, webview: vscode.Webview): GeneratorPlugin[] {
    fs.mkdirSync(generatorsDir, { recursive: true });

    const plugins: GeneratorPlugin[] = [];
    const imgExts = ['.png', '.webp', '.svg', '.jpg', '.jpeg'];

    for (const entry of fs.readdirSync(generatorsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const pluginDir = path.join(generatorsDir, entry.name);
        const manifestPath = path.join(pluginDir, 'manifest.json');
        const viewPath = path.join(pluginDir, 'view.html');
        const managePath = path.join(pluginDir, 'manage.html');
        const logicPath = path.join(pluginDir, 'logic.js');

        if (fs.existsSync(manifestPath) && fs.existsSync(viewPath) && fs.existsSync(logicPath)) {
            try {
                const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
                const htmlContent = fs.readFileSync(viewPath, 'utf8');
                const manageHtml = fs.existsSync(managePath) ? fs.readFileSync(managePath, 'utf8') : '';

                let iconUri = '';
                const candidateIcon = manifest.icon
                    ? path.join(pluginDir, manifest.icon)
                    : fs.readdirSync(pluginDir)
                        .map(f => path.join(pluginDir, f))
                        .find(f => path.basename(f).startsWith('icon.') && imgExts.includes(path.extname(f).toLowerCase()));

                if (candidateIcon && fs.existsSync(candidateIcon)) {
                    iconUri = webview.asWebviewUri(vscode.Uri.file(candidateIcon)).toString();
                }

                delete require.cache[require.resolve(logicPath)];
                const logic = require(logicPath);

                plugins.push({
                    id: manifest.id || entry.name,
                    name: manifest.name || entry.name,
                    description: manifest.description || '',
                    iconUri,
                    htmlContent,
                    manageHtml,
                    onLoad: typeof logic.onLoad === 'function' ? logic.onLoad : undefined,
                    onDestroy: typeof logic.onDestroy === 'function' ? logic.onDestroy : undefined,
                    actions: logic.actions || {},
                    detect: typeof logic.detect === 'function' ? logic.detect : undefined,
                    updateDescription: typeof logic.updateDescription === 'function' ? logic.updateDescription : undefined,
                    manageActions: logic.manageActions || {}
                });
            } catch (err) {
                console.error('Ошибка загрузки модуля ' + entry.name + ':', err);
            }
        }
    }
    return plugins;
}

export function createModuleContext(
    globalConfig: any,
    activeCategoryPath: string,
    panel: vscode.WebviewPanel | undefined,
    onProjectCreated: (fullPath: string) => void
): GeneratorContext {
    return {
        globalConfig,
        activeCategoryPath,
        log: (text: string) => panel?.webview.postMessage({ command: 'logAppend', text }),
        clearLog: () => panel?.webview.postMessage({ command: 'logStart', text: '' }),
        runShell: (exe: string, args: string[], cwd: string) => {
            return new Promise((resolve) => {
                panel?.webview.postMessage({ command: 'logAppend', text: '> ' + exe + ' ' + args.join(' ') + '\n' });
                const child = spawn(exe, args, { cwd, shell: true });
                child.stdout.on('data', d => panel?.webview.postMessage({ command: 'logAppend', text: d.toString() }));
                child.stderr.on('data', d => panel?.webview.postMessage({ command: 'logAppend', text: d.toString() }));
                child.on('close', code => {
                    panel?.webview.postMessage({ command: 'logAppend', text: '--- Код: ' + code + ' ---\n' });
                    resolve(code ?? 0);
                });
            });
        },
        runInTerminal: (title: string, commandText: string, cwd: string) => {
            const term = vscode.window.createTerminal(title);
            term.show();
            term.sendText('cd "' + cwd + '"; ' + commandText);
        },
        spawnDetached: (exe: string, args: string[], cwd: string) => {
            spawn(exe, args, { detached: true, cwd }).unref();
        },
        pickFolder: async () => {
            const res = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false });
            return res && res[0] ? res[0].fsPath : null;
        },
        pickFile: async (filters) => {
            const res = await vscode.window.showOpenDialog({ canSelectFolders: false, canSelectFiles: true, filters });
            return res && res[0] ? res[0].fsPath : null;
        },
        notify: (text: string, isError = false) => {
            if (isError) vscode.window.showErrorMessage(text);
            else vscode.window.showInformationMessage(text);
        },
        registerCreatedProject: (projectFullPath: string) => {
            const infoBase = projectFullPath + '_info';
            fs.mkdirSync(path.join(infoBase, 'icon'), { recursive: true });
            fs.mkdirSync(path.join(infoBase, 'screenshots'), { recursive: true });
            onProjectCreated(projectFullPath);
        }
    };
}
