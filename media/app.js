const vscode = acquireVsCodeApi();

let appConfig = { sdkPath: '', autoOpen: true, categories: [] };
let activeCategoryId = null;
let selectedSettingsCatIndex = 0;

let allProjects = [];
let selectedProject = null;
let currentSlide = 0;

let allGenerators = [];
let activeGeneratorId = null;

// Переменные для Full-режима (зум и перетаскивание)
let isFullscreen = false;
let zoom = 1;
let panX = 0, panY = 0;
let isDragging = false;
let startX = 0, startY = 0;

window.onload = () => {
    vscode.postMessage({ command: 'getInitialData' });
    initFullscreenEvents();
};

function switchTab(name, el) {
    if (document.getElementById('tab-create').classList.contains('active') && name !== 'create' && activeGeneratorId) {
        vscode.postMessage({ command: 'moduleLifecycle', hook: 'onDestroy', moduleId: activeGeneratorId, activeCategoryId });
    }
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.content').forEach(c => c.classList.remove('active'));
    el.classList.add('active');
    document.getElementById('tab-' + name).classList.add('active');
}

function pickFolder(target) {
    vscode.postMessage({ command: 'pickFolder', target });
}

function uploadMedia(mediaType) {
    if (!selectedProject) return;
    vscode.postMessage({
        command: 'uploadMedia',
        mediaType,
        projectPath: selectedProject.fullPath,
        activeCategoryId
    });
}

function sendAction(command, extra = {}) {
    if (!selectedProject) return;
    vscode.postMessage({
        command,
        projectPath: selectedProject.fullPath,
        projectName: selectedProject.folderName,
        pkgName: selectedProject.pkgName,
        activeCategoryId,
        ...extra
    });
}

// === КАТЕГОРИИ И НАСТРОЙКИ ===

function renderCategoryBar() {
    const bar = document.getElementById('categoryBar');
    if (!bar) return;
    bar.innerHTML = '';
    appConfig.categories.forEach(c => {
        const div = document.createElement('div');
        div.className = 'cat-tab' + (c.id === activeCategoryId ? ' active' : '');
        const img = c.iconUri ? `<img src="${c.iconUri}">` : `<span style="font-size:22px;">📁</span>`;
        div.innerHTML = `${img}<span>${c.name || ' '}</span>`;
        div.onclick = () => {
            activeCategoryId = c.id;
            selectedProject = null;
            document.getElementById('projectDetails').innerHTML = '<p style="opacity:0.6;">Выберите проект из списка слева...</p>';
            vscode.postMessage({ command: 'selectCategory', categoryId: c.id });
        };
        bar.appendChild(div);
    });
}

function renderUnityCategories() {
    const list = document.getElementById('unityCategoryList');
    if (!list) return;
    document.getElementById('catCountBadge').textContent = appConfig.categories.length;
    list.innerHTML = '';

    appConfig.categories.forEach((c, idx) => {
        const el = document.createElement('div');
        el.className = 'unity-element' + (idx === selectedSettingsCatIndex ? ' selected' : '');

        el.onclick = () => {
            if (selectedSettingsCatIndex === idx) return;
            selectedSettingsCatIndex = idx;
            list.querySelectorAll('.unity-element').forEach((item, i) => {
                item.classList.toggle('selected', i === idx);
            });
        };

        const iconHtml = c.iconUri ? `<img src="${c.iconUri}">` : `<span style="font-size:11px;opacity:0.6;">Иконка</span>`;
        const borderStyle = c.iconInvalid ? 'border: 1px solid #f14c4c;' : '';

        el.innerHTML = `
            <div class="unity-cat-icon" onclick="event.stopPropagation(); vscode.postMessage({command:'pickCategoryIcon', categoryId:'${c.id}', categories: appConfig.categories, activeCategoryId})" title="Выбрать картинку">${iconHtml}</div>
            <div class="unity-fields">
                <div class="row">
                    <span style="width:70px;font-size:12px;">Название:</span>
                    <input type="text" value="${c.name}" onclick="event.stopPropagation()" oninput="appConfig.categories[${idx}].name = this.value">
                </div>
                <div class="row">
                    <span style="width:70px;font-size:12px;">Папка:</span>
                    <input type="text" id="catPath_${idx}" value="${c.path}" onclick="event.stopPropagation()" oninput="appConfig.categories[${idx}].path = this.value">
                    <button class="secondary" onclick="event.stopPropagation(); vscode.postMessage({command:'pickFolder', target:'catPath', index:${idx}})">Обзор...</button>
                </div>
                <div class="row">
                    <span style="width:70px;font-size:12px;">Картинка:</span>
                    <input type="text" style="${borderStyle}" placeholder="Путь к .png / .webp / .svg..." value="${c.iconSourcePath || ''}"
                        onclick="event.stopPropagation()"
                        oninput="appConfig.categories[${idx}].iconSourcePath = this.value; appConfig.categories[${idx}].iconInvalid = false;"
                        onchange="applyCategoryIconPath(${idx})"
                        onkeydown="if(event.key==='Enter'){ event.preventDefault(); applyCategoryIconPath(${idx}); }">
                    <button class="secondary" onclick="event.stopPropagation(); vscode.postMessage({command:'pickCategoryIcon', categoryId:'${c.id}', categories: appConfig.categories, activeCategoryId})">Обзор...</button>
                </div>
            </div>
        `;
        list.appendChild(el);
    });
}

function applyCategoryIconPath(idx) {
    const cat = appConfig.categories[idx];
    if (!cat) return;
    vscode.postMessage({
        command: 'setCategoryIconPath',
        categoryId: cat.id,
        rawPath: cat.iconSourcePath || '',
        categories: appConfig.categories,
        activeCategoryId
    });
}

function addCategory() {
    appConfig.categories.push({ id: 'cat_' + Date.now(), name: 'Новая категория', path: 'H:\\Dart', iconFile: '', iconSourcePath: '' });
    selectedSettingsCatIndex = appConfig.categories.length - 1;
    renderUnityCategories();
}

function removeSelectedCategory() {
    if (appConfig.categories.length <= 1) return;
    appConfig.categories.splice(selectedSettingsCatIndex, 1);
    selectedSettingsCatIndex = Math.max(0, selectedSettingsCatIndex - 1);
    renderUnityCategories();
}

function saveAllSettings() {
    vscode.postMessage({
        command: 'saveAllSettings',
        sdkPath: document.getElementById('setSdkPath').value,
        autoOpen: document.getElementById('setAutoOpen').checked,
        categories: appConfig.categories,
        activeCategoryId
    });
}

// === УПРАВЛЕНИЕ ПРОЕКТАМИ ===

function renderProjects() {
    const list = document.getElementById('projectsList');
    if (!list) return;
    list.innerHTML = '';
    if (allProjects.length === 0) {
        list.innerHTML = '<div style="padding:14px;opacity:0.6;">Проекты не найдены.<br><small>Убедитесь, что установлен модуль для этого типа проектов.</small></div>';
        return;
    }
    allProjects.forEach(p => {
        const div = document.createElement('div');
        div.className = 'project-item' + (selectedProject && selectedProject.fullPath === p.fullPath ? ' selected' : '');
        div.innerHTML = '<b>' + p.folderName + '</b><br><small>' + p.pkgName + ' • <span style="opacity:0.8;">' + p.badgeText + '</span></small>';
        div.onclick = () => { currentSlide = 0; selectProject(p); };
        list.appendChild(div);
    });
}

function selectProject(p) {
    selectedProject = p;
    renderProjects();
    const details = document.getElementById('projectDetails');
    const iconHtml = p.iconUri
        ? '<img src="' + p.iconUri + '" title="Нажмите, чтобы заменить иконку">'
        : '<span style="opacity:0.6;text-align:center;padding:10px;">🖼️<br>Нажмите для<br>выбора иконки</span>';

    const ownerPlugin = allGenerators.find(g => g.id === p.moduleId);
    const customManageHtml = ownerPlugin && ownerPlugin.manageHtml ? ownerPlugin.manageHtml : '';

    window.currentManagedProject = p;
    window.onManageEvent = null;

    details.innerHTML =
        '<div class="top-section">' +
        '<div class="big-icon-box" onclick="uploadMedia(\'icon\')">' + iconHtml + '</div>' +
        '<div class="info-and-actions">' +
        '<div>' +
        '<h2 style="margin:0 0 6px 0;">' + p.folderName + ' <span class="badge" style="vertical-align:middle;">' + p.badgeText + '</span></h2>' +
        '<div><b>Пакет / Проект:</b> ' + p.pkgName + ' | <b>Версия:</b> ' + p.version + '</div>' +
        '<div><b>Путь:</b> ' + p.fullPath + '</div>' +
        '<div class="row" style="margin: 4px 0; align-items: flex-start;">' +
        '<div><b>Описание:</b> <span style="white-space: pre-wrap;">' + p.description + '</span></div>' +
        '<button class="secondary" style="padding: 2px 8px; font-size: 11px;" onclick="openDescModal()">Редактировать</button>' +
        '</div>' +
        '</div>' +
        '<div>' +
        '<div id="customManageZone" style="margin-bottom:8px;">' + customManageHtml + '</div>' +
        '<div class="btn-row">' +
        '<button class="secondary" onclick="sendAction(\'openInCode\')">Открыть в VSCodium</button>' +
        '<button class="danger" onclick="sendAction(\'deleteProject\')">Удалить проект</button>' +
        '</div>' +
        '</div>' +
        '</div>' +
        '</div>' +
        '<div class="bottom-section">' +
        '<div class="console">Логи сборки...</div>' +
        '<div class="gallery-card">' +
        '<div class="preview-box" id="miniPreview" onwheel="onMiniWheel(event)" onclick="toggleFullscreen(true)"></div>' +
        '<div class="gallery-controls">' +
        '<span id="slideCounter" style="font-size:12px;opacity:0.8;">0 / 0</span>' +
        '<div class="row" style="gap:4px;">' +
        '<button class="secondary" style="padding:4px 8px;" onclick="uploadMedia(\'screenshots\')" title="Добавить скриншоты">+</button>' +
        '<button class="danger" style="padding:4px 8px;" onclick="deleteCurrentScreenshot()" title="Удалить текущее фото">🗑</button>' +
        '<button class="secondary" style="padding:4px 8px;" onclick="changeSlide(-1)">&lt;</button>' +
        '<button class="secondary" style="padding:4px 8px;" onclick="changeSlide(1)">&gt;</button>' +
        '<button style="padding:4px 10px;" onclick="toggleFullscreen(true)">Full</button>' +
        '</div>' +
        '</div>' +
        '</div>' +
        '</div>';

    // Активируем скрипты внутри manage.html модуля (если они там есть)
    const manageZone = document.getElementById('customManageZone');
    manageZone.querySelectorAll('script').forEach(oldScript => {
        const newScript = document.createElement('script');
        newScript.textContent = `{\n${oldScript.textContent}\n}`;
        oldScript.parentNode.replaceChild(newScript, oldScript);
    });

    updateGallery();
}


// === МОДАЛКА ОПИСАНИЯ ===

function openDescModal() {
    if (!selectedProject) return;
    document.getElementById('descTextarea').value = selectedProject.description;
    document.getElementById('descModal').classList.add('open');
    document.getElementById('descTextarea').focus();
}

function closeDescModal() {
    document.getElementById('descModal').classList.remove('open');
}

function applyDescription() {
    if (!selectedProject) return;
    const desc = document.getElementById('descTextarea').value.trim();
    vscode.postMessage({
        command: 'updateDescription',
        moduleId: selectedProject.moduleId,
        projectPath: selectedProject.fullPath,
        description: desc,
        activeCategoryId
    });
    closeDescModal();
}


// === ГАЛЕРЕЯ И FULL-РЕЖИМ ===

function deleteCurrentScreenshot() {
    if (!selectedProject || selectedProject.screenshots.length === 0) return;
    const current = selectedProject.screenshots[currentSlide];
    vscode.postMessage({
        command: 'deleteScreenshot',
        projectPath: selectedProject.fullPath,
        fileName: current.name,
        activeCategoryId
    });
}

function changeSlide(delta) {
    if (!selectedProject || selectedProject.screenshots.length === 0) return;
    const total = selectedProject.screenshots.length;
    currentSlide = (currentSlide + delta + total) % total;
    resetTransform();
    updateGallery();
}

function onMiniWheel(e) {
    e.preventDefault();
    changeSlide(e.deltaY > 0 ? 1 : -1);
}

function updateGallery() {
    const preview = document.getElementById('miniPreview');
    const counter = document.getElementById('slideCounter');
    const fsImg = document.getElementById('fsImage');
    if (!preview || !selectedProject) return;

    const shots = selectedProject.screenshots;
    if (shots.length === 0) {
        currentSlide = 0;
        preview.innerHTML = '<span style="opacity:0.5;font-size:12px;">Нет скриншотов</span>';
        counter.textContent = '0 / 0';
        if (isFullscreen) toggleFullscreen(false);
        return;
    }
    if (currentSlide >= shots.length) currentSlide = shots.length - 1;
    const src = shots[currentSlide].uri;
    preview.innerHTML = '<img src="' + src + '" title="Нажмите для Full-режима">';
    counter.textContent = (currentSlide + 1) + ' / ' + shots.length;
    if (fsImg) fsImg.src = src;
}

function toggleFullscreen(open) {
    if (!selectedProject || selectedProject.screenshots.length === 0) return;
    isFullscreen = open;
    const overlay = document.getElementById('fsOverlay');
    if (open) {
        resetTransform();
        updateGallery();
        overlay.classList.add('open');
    } else {
        overlay.classList.remove('open');
    }
}

function resetTransform() {
    zoom = 1; panX = 0; panY = 0;
    applyTransform();
}

function applyTransform() {
    const img = document.getElementById('fsImage');
    if (img) img.style.transform = 'translate(' + panX + 'px, ' + panY + 'px) scale(' + zoom + ')';
}

function initFullscreenEvents() {
    const overlay = document.getElementById('fsOverlay');
    const img = document.getElementById('fsImage');
    if (!overlay || !img) return;

    overlay.addEventListener('wheel', (e) => {
        if (!isFullscreen) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.15 : 0.85;
        zoom = Math.min(Math.max(0.3, zoom * factor), 8);
        applyTransform();
    });

    img.addEventListener('mousedown', (e) => {
        e.preventDefault();
        isDragging = true;
        startX = e.clientX - panX;
        startY = e.clientY - panY;
    });

    window.addEventListener('mousemove', (e) => {
        if (!isDragging || !isFullscreen) return;
        panX = e.clientX - startX;
        panY = e.clientY - startY;
        applyTransform();
    });

    window.addEventListener('mouseup', () => { isDragging = false; });

    window.addEventListener('keydown', (e) => {
        if (!isFullscreen) return;
        if (e.key === 'Escape') toggleFullscreen(false);
        if (e.key === 'ArrowLeft') changeSlide(-1);
        if (e.key === 'ArrowRight') changeSlide(1);
    });
}

// === МОДУЛИ СОЗДАНИЯ ПРОЕКТОВ ===

window.callModule = function (action, payload = {}) {
    if (!activeGeneratorId) return;
    vscode.postMessage({
        command: 'moduleAction',
        moduleId: activeGeneratorId,
        action,
        payload,
        activeCategoryId
    });
};

function renderGeneratorsList() {
    const list = document.getElementById('generatorsList');
    if (!list) return;
    list.innerHTML = '';

    if (allGenerators.length === 0) {
        list.innerHTML = '<div style="padding:14px;opacity:0.6;font-size:12px;">Модулей пока нет.<br>Нажмите «Папка модулей» внизу и добавьте свой плагин.</div>';
        return;
    }

    allGenerators.forEach(g => {
        const div = document.createElement('div');
        div.className = 'gen-item' + (g.id === activeGeneratorId ? ' selected' : '');
        const iconHtml = g.iconUri ? '<img src="' + g.iconUri + '">' : '<span style="font-size:20px;">🧩</span>';
        div.innerHTML = iconHtml + '<div><b>' + g.name + '</b><br><small style="opacity:0.7;">' + g.description + '</small></div>';
        div.onclick = () => switchGeneratorModule(g);
        list.appendChild(div);
    });

    if (!activeGeneratorId && allGenerators.length > 0) {
        switchGeneratorModule(allGenerators[0]);
    }
}

function switchGeneratorModule(g) {
    if (activeGeneratorId && activeGeneratorId !== g.id) {
        vscode.postMessage({ command: 'moduleLifecycle', hook: 'onDestroy', moduleId: activeGeneratorId, activeCategoryId });
    }

    activeGeneratorId = g.id;
    renderGeneratorsList();

    window.onModuleLoad = null;
    window.onModuleEvent = null;

    const container = document.getElementById('moduleViewContainer');
    container.innerHTML = g.htmlContent;

    container.querySelectorAll('script').forEach(oldScript => {
        const newScript = document.createElement('script');
        newScript.textContent = `{\n${oldScript.textContent}\n}`;
        oldScript.parentNode.replaceChild(newScript, oldScript);
    });

    vscode.postMessage({ command: 'moduleLifecycle', hook: 'onLoad', moduleId: g.id, activeCategoryId });
}

// === ПРИЁМ СООБЩЕНИЙ ОТ EXTENSION.TS ===

window.addEventListener('message', event => {
    const msg = event.data;
    if (msg.command === 'stateUpdated') {
        appConfig = msg.config;
        activeCategoryId = msg.activeCategoryId;
        allProjects = msg.projects || [];

        document.getElementById('setSdkPath').value = appConfig.sdkPath || '';
        document.getElementById('setAutoOpen').checked = !!appConfig.autoOpen;

        renderCategoryBar();
        renderUnityCategories();
        renderProjects();

        if (msg.generators) {
            allGenerators = msg.generators;
            renderGeneratorsList();
        }

        if (selectedProject) {
            const refreshed = allProjects.find(x => x.fullPath === selectedProject.fullPath);
            if (refreshed) {
                selectProject(refreshed);
            } else {
                selectedProject = null;
                document.getElementById('projectDetails').innerHTML = '<p style="opacity:0.6;">Выберите проект из списка слева...</p>';
            }
        }
    }
    else if (msg.command === 'manageEvent') {
        if (selectedProject && msg.moduleId === selectedProject.moduleId && typeof window.onManageEvent === 'function') {
            window.onManageEvent(msg.event, msg.data);
        }
    } else if (msg.command === 'folderPicked') {
        if (msg.target === 'catPath') {
            appConfig.categories[msg.index].path = msg.path;
            renderUnityCategories();
        } else {
            const el = document.getElementById(msg.target);
            if (el) el.value = msg.path;
        }
    } else if (msg.command === 'iconPathValidated') {
        const cat = appConfig.categories.find(c => c.id === msg.categoryId);
        if (cat && !msg.valid) {
            cat.iconInvalid = true;
            renderUnityCategories();
        }
    } else if (msg.command === 'moduleLoaded') {
        if (msg.moduleId === activeGeneratorId && typeof window.onModuleLoad === 'function') {
            window.onModuleLoad(msg.data);
        }
    } else if (msg.command === 'moduleEvent') {
        if (msg.moduleId === activeGeneratorId && typeof window.onModuleEvent === 'function') {
            window.onModuleEvent(msg.event, msg.data);
        }
    } else if (msg.command === 'githubRegistryLoaded') {
        const list = document.getElementById('githubModulesList');
        if (!msg.modules || msg.modules.length === 0) {
            list.innerHTML = '<p style="opacity:0.6;">В репозитории пока нет опубликованных модулей.</p>';
            return;
        }
        list.innerHTML = '';
        msg.modules.forEach(m => {
            const isInstalled = (msg.installedIds || []).includes(m.id);
            const iconHtml = m.iconUrl
                ? '<img src="' + m.iconUrl + '" style="width:36px;height:36px;object-fit:contain;border-radius:4px;" onerror="this.outerHTML=\'<span style=font-size:26px;>🧩</span>\'">'
                : '<span style="font-size:26px;">🧩</span>';
            const card = document.createElement('div');
            card.style.cssText = 'display:flex;align-items:center;gap:12px;padding:10px;border:1px solid var(--vscode-panel-border);border-radius:6px;background:var(--vscode-sideBar-background);';
            card.innerHTML =
                iconHtml +
                '<div style="flex:1;min-width:0;">' +
                '<b>' + m.name + '</b> <small style="opacity:0.6;">(ветка: ' + m.branch + ')</small><br>' +
                '<small style="opacity:0.8;">' + m.description + '</small>' +
                '</div>' +
                '<div class="row" style="flex-shrink:0;">' +
                '<a href="' + m.readmeUrl + '" style="text-decoration:none;"><button class="secondary">README</button></a>' +
                '<button id="gh_btn_' + m.id + '" onclick="installGithubMod(\'' + m.id + '\',\'' + m.branch + '\',\'' + m.zipUrl + '\', this)">' +
                (isInstalled ? 'Обновить' : 'Скачать') +
                '</button>' +
                '</div>';
            list.appendChild(card);
        });
    } else if (msg.command === 'githubRegistryError') {
        document.getElementById('githubModulesList').innerHTML =
            '<p style="color:#f14c4c;">⚠️ ' + msg.error + '</p>';

    } else if (msg.command === 'githubModuleInstalled') {
        const btn = document.getElementById('gh_btn_' + msg.id);
        if (btn) {
            btn.disabled = false;
            btn.textContent = 'Установлен ✓';
        }
    } else if (msg.command === 'logStart' || msg.command === 'logAppend' || msg.command === 'logEnd') {
        const activeConsole = document.querySelector('.content.active .console');
        if (activeConsole) {
            if (msg.command === 'logStart') activeConsole.textContent = msg.text;
            else activeConsole.textContent += msg.text;
            activeConsole.scrollTop = activeConsole.scrollHeight;
        }
    }
});

function openGithubStore() {
    document.getElementById('githubModal').classList.add('open');
    document.getElementById('githubModulesList').innerHTML = '<p style="opacity:0.6;">Загрузка списка из репозитория...</p>';
    vscode.postMessage({ command: 'fetchGithubRegistry' });
}

function closeGithubStore() {
    document.getElementById('githubModal').classList.remove('open');
}

function installGithubMod(id, branch, zipUrl, btn) {
    btn.disabled = true;
    btn.textContent = 'Скачивание...';
    vscode.postMessage({ command: 'installGithubModule', id, branch, zipUrl, activeCategoryId });
}

window.callManageModule = function (action, payload = {}) {
    if (!selectedProject || !selectedProject.moduleId) return;
    vscode.postMessage({
        command: 'manageAction',
        moduleId: selectedProject.moduleId,
        action,
        project: selectedProject,
        payload,
        activeCategoryId
    });
};
