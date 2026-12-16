import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';

type LogRunner = (
    exe: string,
    args: string[],
    cwd: string,
    panel: vscode.WebviewPanel | undefined,
    onDone: (code: number | null) => void
) => void;

function checkCommand(cmd: string): boolean {
    try {
        execSync(cmd, { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
}

export async function buildForLinux(
    projectPath: string,
    sdkPath: string,
    panel: vscode.WebviewPanel | undefined,
    runCommandWithLogs: LogRunner
) {
    const log = (text: string) => panel?.webview.postMessage({ command: 'logAppend', text });
    panel?.webview.postMessage({ command: 'logStart', text: '=== Проверка окружения для сборки под Linux ===\n' });

    // Проверяем, включена ли поддержка Linux в самом проекте
    if (!fs.existsSync(path.join(projectPath, 'linux'))) {
        log('[!] В проекте отсутствует папка /linux. Добавляю платформу автоматически...\n');
        execSync(`"${sdkPath}" create . --platforms=linux`, { cwd: projectPath });
    }

    // Вариант 1: Мы уже работаем на Linux
    if (process.platform === 'linux') {
        log('[OK] Обнаружена нативная ОС Linux. Запускаю прямую сборку...\n');
        runCommandWithLogs(sdkPath, ['build', 'linux', '--release'], projectPath, panel, (code) => {
            if (code === 0) vscode.window.showInformationMessage('Сборка под Linux успешно завершена!');
        });
        return;
    }

    // Вариант 2: Проверка WSL2 + установленный Flutter внутри Ubuntu/Linux
    log('Проверка WSL2... ');
    const hasWsl = checkCommand('wsl --status');
    if (hasWsl) {
        const hasWslFlutter = checkCommand('wsl bash -ic "which flutter"');
        if (hasWslFlutter) {
            log('[OK] Найден WSL2 с установленным Flutter SDK!\nЗапускаю кросс-сборку через WSL...\n\n');
            runCommandWithLogs('wsl', ['bash', '-ic', '"flutter build linux --release"'], projectPath, panel, (code) => {
                if (code === 0) vscode.window.showInformationMessage('Сборка под Linux (через WSL2) завершена!');
            });
            return;
        } else {
            log('[WSL установлен, но Flutter внутри Linux не найден]\n');
        }
    } else {
        log('[Не найден]\n');
    }

    // Вариант 3: Проверка Docker (и запущен ли Docker Daemon)
    log('Проверка Docker... ');
    const hasDockerCli = checkCommand('docker --version');
    if (hasDockerCli) {
        const isDockerRunning = checkCommand('docker info');
        if (isDockerRunning) {
            log('[OK] Docker запущен! Использую образ ghcr.io/cirruslabs/flutter:stable\n');
            log('Примечание: при первом запуске скачается Linux-образ Flutter (~1.5 ГБ).\n\n');
            const dockerArgs = [
                'run', '--rm',
                '-v', `"${projectPath}:/app"`,
                '-w', '/app',
                'ghcr.io/cirruslabs/flutter:stable',
                'bash', '-c',
                '"apt-get update && apt-get install -y clang cmake ninja-build pkg-config libgtk-3-dev && flutter build linux --release"'
            ];
            runCommandWithLogs('docker', dockerArgs, projectPath, panel, (code) => {
                if (code === 0) vscode.window.showInformationMessage('Сборка под Linux (через Docker) завершена!');
            });
            return;
        } else {
            log('[Docker установлен, но служба не запущена!]\n');
        }
    } else {
        log('[Не найден]\n');
    }

    // Вариант 4: Ничего не готово — выводим красивую шпаргалку пользователю
    const helpMessage = `
====================================================================
❌ НЕ УДАЛОСЬ ЗАПУСТИТЬ СБОРКУ ПОД LINUX НАПРЯМУЮ ИЗ WINDOWS
====================================================================
Компилятор Flutter для Linux требует системные библиотеки GTK и Clang,
которые отсутствуют в Windows. Выберите любой из 3 способов решения:

[ВАРИАНТ 1 — САМЫЙ ПРОСТОЙ: DOCKER DESKTOP]
${hasDockerCli
    ? '👉 У вас уже установлен Docker! Просто запустите программу Docker Desktop, дождитесь зелёного статуса и снова нажмите «Сборка Linux».'
    : '1. Установите Docker Desktop для Windows (winget install Docker.DockerDesktop).\n2. Запустите Docker Desktop.\n3. Нажмите «Сборка Linux» ещё раз — расширение само скачает контейнер и соберёт бинарник.'}

[ВАРИАНТ 2 — ЧЕРЕЗ ПОДСИСТЕМУ LINUX (WSL2)]
${hasWsl
    ? '👉 WSL2 у вас уже есть! Откройте терминал Ubuntu и установите туда Linux-версию Flutter + зависимости:\n   sudo apt update && sudo apt install -y clang cmake ninja-build pkg-config libgtk-3-dev git curl unzip\n   После этого кнопка «Сборка Linux» заработает автоматически.'
    : '1. Откройте PowerShell от администратора и выполните: wsl --install\n2. Перезагрузите ПК, откройте Ubuntu и поставьте туда Flutter SDK для Linux.'}

[ВАРИАНТ 3 — СБОРКА НА ЦЕЛЕВОМ СЕРВЕРЕ / ПК С LINUX]
Просто скопируйте папку этого проекта на машину с Linux (или в Git-репозиторий)
и выполните там в терминале:
   flutter build linux --release
Готовый бинарник появится в папке: build/linux/x64/release/bundle/
====================================================================
`;
    log(helpMessage);
    vscode.window.showWarningMessage('Для сборки под Linux нужен Docker или WSL2. Подробная инструкция выведена в лог.');
}
