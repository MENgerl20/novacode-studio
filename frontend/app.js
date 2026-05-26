import { api } from './api.js';
import { state, updateState } from './state.js';

// NovaCode App Logic

// App State
let openedFolder = null;
let folderContents = new Map(); // path -> Array of items
let expandedFolders = new Set();
let openFiles = []; // Array of { filepath, name, originalContent, isUnsaved }
let activeFile = null;
let monacoEditor = null;
let monacoEditorRight = null;
let currentTheme = 'nebula';
let terminalCwd = 'C:/';
let recentFolders = [];
let treeFilterQuery = '';

function syncState() {
    updateState({
        openedFolder,
        openFiles,
        activeFile,
        terminalCwd
    });
}

// Toast Notification Manager
class ToastNotificationManager {
    constructor() {
        this.container = document.getElementById('toast-container');
        this.theme = localStorage.getItem('novacode_toast_theme') || 'neon';
        
        // Bind settings selector
        const themeSelector = document.getElementById('setting-toast-theme');
        if (themeSelector) {
            themeSelector.value = this.theme;
            themeSelector.addEventListener('change', (e) => {
                this.theme = e.target.value;
                localStorage.setItem('novacode_toast_theme', this.theme);
                saveAppPreferences();
                this.show('info', 'Notification Style', `Theme changed to ${e.target.selectedOptions[0].text}`);
            });
        }
    }
    
    show(type, title, message) {
        if (!this.container) {
            this.container = document.getElementById('toast-container');
        }
        if (!this.container) return;
        
        const toast = document.createElement('div');
        toast.className = `toast toast-theme-${this.theme} toast-${type}`;
        
        let iconName = 'info';
        if (type === 'success') iconName = 'check-circle';
        else if (type === 'error') iconName = 'x-circle';
        else if (type === 'warning') iconName = 'alert-triangle';
        
        toast.innerHTML = `
            <div class="toast-icon">
                <i data-lucide="${iconName}"></i>
            </div>
            <div class="toast-body">
                <span class="toast-title">${title}</span>
                <span class="toast-message">${message}</span>
            </div>
        `;
        
        this.container.appendChild(toast);
        lucide.createIcons({ attrs: { class: 'lucide' } });
        
        // Auto-remove after 4s
        const autoRemove = setTimeout(() => {
            this.dismiss(toast);
        }, 4000);
        
        // Dismiss on click
        toast.addEventListener('click', () => {
            clearTimeout(autoRemove);
            this.dismiss(toast);
        });
    }
    
    dismiss(toast) {
        toast.classList.add('toast-fade-out');
        toast.addEventListener('animationend', () => {
            toast.remove();
        });
    }
    
    success(title, msg) { this.show('success', title, msg); }
    error(title, msg) { this.show('error', title, msg); }
    warn(title, msg) { this.show('warning', title, msg); }
    info(title, msg) { this.show('info', title, msg); }
}

let toasts;

// Init on Load
document.addEventListener('DOMContentLoaded', () => {
    toasts = new ToastNotificationManager();
    loadAppPreferences();
    initRecentFolders();
    setupUIEventListeners();
    setupShortcuts();
    setupCommandPalette();
    initLiveServerPlugin();
    
    // Set default terminal prompt
    document.getElementById('terminal-prompt-str').textContent = terminalCwd + '>';
});

// Wait for pywebview to inject api
window.addEventListener('pywebviewready', () => {
    showStatusMessage('NovaCode Backend connected.');
    // Enable relevant buttons
    document.getElementById('btn-open-folder-tree').disabled = false;
    
    // Initialize Monaco Editor
    initMonaco().then(() => {
        showStatusMessage('Monaco Editor loaded. Ready.');
        loadWorkspaceState();
    });
});

let isPaletteOpen = false;
let paletteSelectedIndex = 0;
let filteredCommands = [];
let isZenMode = false;
let paletteMode = 'commands'; // 'commands' or 'languages'

function setupCommandPalette() {
    const paletteEl = document.getElementById('command-palette');
    const inputEl = document.getElementById('command-palette-input');
    const listEl = document.getElementById('command-palette-list');
    
    // Commands registry
    const commandsRegistry = [
        { id: 'open-folder', label: 'File: Open Workspace Directory...', shortcut: 'Ctrl + O', action: () => openFolder() },
        { id: 'new-file', label: 'File: Create New File', shortcut: '', action: () => createNewFileAtRoot() },
        { id: 'new-folder', label: 'File: Create New Directory', shortcut: '', action: () => createNewFolderAtRoot() },
        { id: 'save-file', label: 'File: Save Current File', shortcut: 'Ctrl + S', action: () => saveActiveFile() },
        { id: 'close-tab', label: 'File: Close Active Tab', shortcut: 'Ctrl + W', action: () => { if (activeFile) closeTab(activeFile); } },
        { id: 'toggle-sidebar', label: 'View: Toggle Sidebar Panel', shortcut: 'Ctrl + B', action: () => {
            const activeBtn = document.querySelector('.nav-btn.active');
            if (activeBtn) {
                activeBtn.click();
            } else {
                const explorerBtn = document.getElementById('btn-nav-explorer');
                if (explorerBtn) explorerBtn.click();
            }
        }},
        { id: 'toggle-terminal', label: 'View: Toggle Bottom Terminal', shortcut: 'Ctrl + `', action: () => {
            const bottomPanel = document.getElementById('bottom-panel-container');
            if (bottomPanel) {
                bottomPanel.classList.toggle('collapsed');
                setTimeout(() => { if (monacoEditor) monacoEditor.layout(); }, 300);
            }
        }},
        { id: 'theme-nebula', label: 'Preferences: Color Theme - Dark Nebula', action: () => {
            applyTheme('nebula');
            syncThemeCardsActive('nebula');
        }},
        { id: 'theme-cyberpunk', label: 'Preferences: Color Theme - Cyberpunk 2077', action: () => {
            applyTheme('cyberpunk');
            syncThemeCardsActive('cyberpunk');
        }},
        { id: 'theme-mint', label: 'Preferences: Color Theme - Forest Mint', action: () => {
            applyTheme('mint');
            syncThemeCardsActive('mint');
        }},
        { id: 'theme-sakura', label: 'Preferences: Color Theme - Sakura Light', action: () => {
            applyTheme('sakura');
            syncThemeCardsActive('sakura');
        }},
        { id: 'zen-mode', label: 'View: Toggle Zen Mode (Distraction Free)', shortcut: 'Ctrl + K Z', action: () => toggleZenMode() },
        { id: 'run-ai', label: 'AI: Suggest Code Corrections', shortcut: 'Ctrl + I', action: () => runAssistant() }
    ];

    // Languages registry
    const languagesRegistry = [
        { label: 'Python', shortcut: 'python', action: () => setLanguageMode('python') },
        { label: 'JavaScript', shortcut: 'javascript', action: () => setLanguageMode('javascript') },
        { label: 'TypeScript', shortcut: 'typescript', action: () => setLanguageMode('typescript') },
        { label: 'HTML', shortcut: 'html', action: () => setLanguageMode('html') },
        { label: 'CSS', shortcut: 'css', action: () => setLanguageMode('css') },
        { label: 'JSON', shortcut: 'json', action: () => setLanguageMode('json') },
        { label: 'Markdown', shortcut: 'markdown', action: () => setLanguageMode('markdown') },
        { label: 'Plain Text', shortcut: 'plaintext', action: () => setLanguageMode('plaintext') }
    ];

    window.openLanguageSelector = () => {
        paletteMode = 'languages';
        isPaletteOpen = true;
        paletteEl.classList.remove('hidden');
        inputEl.value = '';
        inputEl.placeholder = 'Select Language Mode...';
        paletteSelectedIndex = 0;
        filterCommands('');
        inputEl.focus();
    };

    // Listen for Ctrl+Shift+P and Escape
    window.addEventListener('keydown', (e) => {
        if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'p') {
            e.preventDefault();
            togglePalette();
        } else if (e.key === 'Escape' && isPaletteOpen) {
            closePalette();
        } else if (e.key === 'Escape' && isZenMode && !isPaletteOpen) {
            toggleZenMode();
        }
    });

    function togglePalette() {
        if (isPaletteOpen) {
            closePalette();
        } else {
            openPalette();
        }
    }

    function openPalette() {
        paletteMode = 'commands';
        inputEl.placeholder = 'Type a command to execute...';
        isPaletteOpen = true;
        paletteEl.classList.remove('hidden');
        inputEl.value = '';
        paletteSelectedIndex = 0;
        filterCommands('');
        inputEl.focus();
    }

    function closePalette() {
        isPaletteOpen = false;
        paletteEl.classList.add('hidden');
    }

    // Filter and Render
    inputEl.addEventListener('input', (e) => {
        paletteSelectedIndex = 0;
        filterCommands(e.target.value);
    });

    function filterCommands(query) {
        const lowerQ = query.toLowerCase();
        const registry = paletteMode === 'languages' ? languagesRegistry : commandsRegistry;
        if (!lowerQ) {
            filteredCommands = [...registry];
        } else {
            filteredCommands = registry.filter(cmd => 
                cmd.label.toLowerCase().includes(lowerQ)
            );
        }
        renderCommands(query);
    }

    function renderCommands(query) {
        listEl.innerHTML = '';
        if (filteredCommands.length === 0) {
            listEl.innerHTML = '<div class="command-palette-empty">No commands found</div>';
            return;
        }

        filteredCommands.forEach((cmd, idx) => {
            const item = document.createElement('div');
            item.className = 'command-palette-item';
            if (idx === paletteSelectedIndex) {
                item.classList.add('active');
            }

            // Highlight matches
            let labelHTML = cmd.label;
            if (query) {
                const regex = new RegExp(`(${escapeRegex(query)})`, 'gi');
                labelHTML = cmd.label.replace(regex, '<mark>$1</mark>');
            }

            item.innerHTML = `
                <span class="command-palette-item-text">${labelHTML}</span>
                ${cmd.shortcut ? `<span class="command-palette-item-shortcut">${cmd.shortcut}</span>` : ''}
            `;

            // Click executing
            item.addEventListener('click', () => {
                cmd.action();
                closePalette();
            });

            listEl.appendChild(item);
        });

        // Scroll active item into view
        const activeItem = listEl.querySelector('.command-palette-item.active');
        if (activeItem) {
            activeItem.scrollIntoView({ block: 'nearest' });
        }
    }

    // Keyboard navigation
    inputEl.addEventListener('keydown', (e) => {
        if (!isPaletteOpen || filteredCommands.length === 0) return;

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            paletteSelectedIndex = (paletteSelectedIndex + 1) % filteredCommands.length;
            renderCommands(inputEl.value);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            paletteSelectedIndex = (paletteSelectedIndex - 1 + filteredCommands.length) % filteredCommands.length;
            renderCommands(inputEl.value);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const cmd = filteredCommands[paletteSelectedIndex];
            if (cmd) {
                cmd.action();
                closePalette();
            }
        }
    });

    // Close palette on backdrop click
    paletteEl.addEventListener('click', (e) => {
        if (e.target === paletteEl) {
            closePalette();
        }
    });
}

function syncThemeCardsActive(theme) {
    const themeCards = document.querySelectorAll('.theme-card');
    themeCards.forEach(c => {
        const btn = c.querySelector('.btn-apply-theme');
        if (c.dataset.theme === theme) {
            c.classList.add('active');
            if (btn) {
                btn.textContent = 'Active';
                btn.disabled = true;
            }
        } else {
            c.classList.remove('active');
            if (btn) {
                btn.textContent = 'Apply';
                btn.disabled = false;
            }
        }
    });
}

function toggleZenMode() {
    isZenMode = !isZenMode;
    if (isZenMode) {
        document.body.classList.add('zen-mode-active');
        toasts.success("Zen Mode", "Zen Mode active. Press Esc to exit.");
    } else {
        document.body.classList.remove('zen-mode-active');
        toasts.info("Zen Mode", "Zen Mode disabled.");
    }
    // Re-layout editor
    setTimeout(() => { if (monacoEditor) monacoEditor.layout(); }, 300);
}

// Monaco Setup
function initMonaco() {
    return new Promise((resolve) => {
        if (typeof require === 'undefined') {
            console.error("Monaco loader not available!");
            resolve();
            return;
        }
        
        require.config({ paths: { vs: 'https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.39.0/min/vs' } });
        require(['vs/editor/editor.main'], function () {
            registerCustomMonacoThemes();
            
            const container = document.getElementById('monaco-editor-target');
            monacoEditor = monaco.editor.create(container, {
                value: '',
                language: 'plaintext',
                theme: currentTheme + '-monaco',
                automaticLayout: true,
                fontSize: parseInt(document.getElementById('setting-font-size').value) || 14,
                wordWrap: document.getElementById('setting-word-wrap').checked ? 'on' : 'off',
                lineNumbers: document.getElementById('setting-line-numbers').checked ? 'on' : 'off',
                minimap: { enabled: document.getElementById('setting-minimap').checked },
                cursorBlinking: 'smooth',
                cursorSmoothCaretAnimation: 'on',
                fontFamily: "'JetBrains Mono', 'Fira Code', Consolas, monospace"
            });
            
            // Track changes for save indicator
            monacoEditor.onDidChangeModelContent(() => {
                if (activeFile) {
                    const activeTabInfo = openFiles.find(f => f.filepath === activeFile);
                    if (activeTabInfo) {
                        const currentVal = monacoEditor.getValue();
                        const isDirty = currentVal !== activeTabInfo.originalContent;
                        if (isDirty !== activeTabInfo.isUnsaved) {
                            activeTabInfo.isUnsaved = isDirty;
                            updateTabsUI();
                            updateGitMockStatus();
                        }
                    }
                }
            });

            // Update status bar line/col
            monacoEditor.onDidChangeCursorPosition((e) => {
                document.getElementById('status-editor-pos').textContent = `Ln ${e.position.lineNumber}, Col ${e.position.column}`;
            });

            resolve();
        });
    });
}

function registerCustomMonacoThemes() {
    monaco.editor.defineTheme('nebula-monaco', {
        base: 'vs-dark',
        inherit: true,
        rules: [
            { token: 'comment', foreground: '6272a4', fontStyle: 'italic' },
            { token: 'keyword', foreground: 'c084fc', fontStyle: 'bold' },
            { token: 'identifier', foreground: 'e6e4f0' },
            { token: 'string', foreground: '22d3ee' },
            { token: 'number', foreground: 'fb923c' },
            { token: 'type', foreground: '34d399' }
        ],
        colors: {
            'editor.background': '#08060f',
            'editor.foreground': '#e6e4f0',
            'editor.lineHighlightBackground': '#150f2b',
            'editorCursor.foreground': '#c084fc',
            'editorLineNumber.foreground': '#4f4b66',
            'editorLineNumber.activeForeground': '#c084fc',
            'editor.selectionBackground': '#2e2554',
            'editor.inactiveSelectionBackground': '#1b1633'
        }
    });

    monaco.editor.defineTheme('cyberpunk-monaco', {
        base: 'vs-dark',
        inherit: true,
        rules: [
            { token: 'comment', foreground: '00f0ff', fontStyle: 'italic' },
            { token: 'keyword', foreground: 'ff0055', fontStyle: 'bold' },
            { token: 'identifier', foreground: 'fcee0a' },
            { token: 'string', foreground: 'ffffff' },
            { token: 'number', foreground: '00f0ff' }
        ],
        colors: {
            'editor.background': '#06070a',
            'editor.foreground': '#00f0ff',
            'editor.lineHighlightBackground': '#141620',
            'editorCursor.foreground': '#ff0055',
            'editorLineNumber.foreground': '#2b2e3c',
            'editorLineNumber.activeForeground': '#ff0055',
            'editor.selectionBackground': '#3a0018',
            'editor.inactiveSelectionBackground': '#22000e'
        }
    });

    monaco.editor.defineTheme('mint-monaco', {
        base: 'vs-dark',
        inherit: true,
        rules: [
            { token: 'comment', foreground: '4f7a63', fontStyle: 'italic' },
            { token: 'keyword', foreground: '10b981', fontStyle: 'bold' },
            { token: 'identifier', foreground: 'ecfdf5' },
            { token: 'string', foreground: 'a7f3d0' },
            { token: 'number', foreground: 'fbbf24' }
        ],
        colors: {
            'editor.background': '#0c120f',
            'editor.foreground': '#ecfdf5',
            'editor.lineHighlightBackground': '#182d23',
            'editorCursor.foreground': '#10b981',
            'editorLineNumber.foreground': '#223c2f',
            'editorLineNumber.activeForeground': '#10b981',
            'editor.selectionBackground': '#163f2b',
            'editor.inactiveSelectionBackground': '#0e281b'
        }
    });

    monaco.editor.defineTheme('sakura-monaco', {
        base: 'vs',
        inherit: true,
        rules: [
            { token: 'comment', foreground: '9f1239', fontStyle: 'italic' },
            { token: 'keyword', foreground: 'ec4899', fontStyle: 'bold' },
            { token: 'identifier', foreground: '4c0519' },
            { token: 'string', foreground: 'db2777' },
            { token: 'number', foreground: 'b45309' }
        ],
        colors: {
            'editor.background': '#ffffff',
            'editor.foreground': '#4c0519',
            'editor.lineHighlightBackground': '#fff1f2',
            'editorCursor.foreground': '#ec4899',
            'editorLineNumber.foreground': '#fecdd3',
            'editorLineNumber.activeForeground': '#ec4899',
            'editor.selectionBackground': '#fce7f3',
            'editor.inactiveSelectionBackground': '#fdf2f8'
        }
    });
}

// UI Event Binding
function setupUIEventListeners() {
    // Sidebar Navigation Buttons
    const navButtons = document.querySelectorAll('.nav-btn');
    const sidebarPanel = document.getElementById('sidebar-panel-container');
    const panelContents = document.querySelectorAll('.panel-content');
    
    navButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const isSettings = btn.id === 'btn-nav-settings';
            const targetPanelId = btn.id.replace('btn-nav-', 'panel-');
            
            // Toggle sidebar open/close if clicking active button
            if (btn.classList.contains('active')) {
                sidebarPanel.classList.toggle('collapsed');
                btn.classList.remove('active');
            } else {
                sidebarPanel.classList.remove('collapsed');
                navButtons.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                
                panelContents.forEach(p => {
                    if (p.id === targetPanelId) {
                        p.classList.add('active');
                    } else {
                        p.classList.remove('active');
                    }
                });
            }
            // Trigger Monaco re-layout
            setTimeout(() => { if (monacoEditor) monacoEditor.layout(); }, 300);
        });
    });

    // Welcome actions
    document.getElementById('btn-welcome-open-folder').addEventListener('click', openFolder);
    document.getElementById('btn-welcome-new-file').addEventListener('click', createNewFileAtRoot);
    document.getElementById('btn-open-folder-tree').addEventListener('click', openFolder);

    // Explorer actions
    document.getElementById('btn-explorer-new-file').addEventListener('click', createNewFileAtRoot);
    document.getElementById('btn-explorer-new-folder').addEventListener('click', createNewFolderAtRoot);
    document.getElementById('btn-explorer-refresh').addEventListener('click', refreshWorkspace);

    // Themes selection
    const themeCards = document.querySelectorAll('.theme-card');
    themeCards.forEach(card => {
        card.addEventListener('click', () => {
            const theme = card.dataset.theme;
            applyTheme(theme);
            themeCards.forEach(c => {
                c.classList.remove('active');
                const btn = c.querySelector('.btn-apply-theme');
                if (btn) {
                    btn.textContent = 'Apply';
                    btn.disabled = false;
                }
            });
            card.classList.add('active');
            const activeBtn = card.querySelector('.btn-apply-theme');
            if (activeBtn) {
                activeBtn.textContent = 'Active';
                activeBtn.disabled = true;
            }
            saveAppPreferences();
        });
    });

    // Settings actions
    const fontSizeSlider = document.getElementById('setting-font-size');
    fontSizeSlider.addEventListener('input', (e) => {
        const val = e.target.value;
        document.getElementById('label-font-size').textContent = val + 'px';
        if (monacoEditor) {
            monacoEditor.updateOptions({ fontSize: parseInt(val) });
        }
        saveAppPreferences();
    });

    document.getElementById('setting-word-wrap').addEventListener('change', (e) => {
        if (monacoEditor) {
            monacoEditor.updateOptions({ wordWrap: e.target.checked ? 'on' : 'off' });
        }
        saveAppPreferences();
    });

    document.getElementById('setting-line-numbers').addEventListener('change', (e) => {
        if (monacoEditor) {
            monacoEditor.updateOptions({ lineNumbers: e.target.checked ? 'on' : 'off' });
        }
        saveAppPreferences();
    });

    document.getElementById('setting-minimap').addEventListener('change', (e) => {
        if (monacoEditor) {
            monacoEditor.updateOptions({ minimap: { enabled: e.target.checked } });
        }
        saveAppPreferences();
    });

    // Preview Toggle Editor/Preview listener
    const previewToggleBtn = document.getElementById('btn-preview-toggle-editor');
    if (previewToggleBtn) {
        previewToggleBtn.addEventListener('click', () => {
            const editor = document.getElementById('monaco-editor-target');
            const preview = document.getElementById('preview-viewer-container');
            const btn = document.getElementById('btn-preview-toggle-editor');
            
            if (editor.classList.contains('hidden')) {
                editor.classList.remove('hidden');
                preview.classList.add('hidden');
                btn.textContent = "Show Preview";
                if (monacoEditor) {
                    monacoEditor.focus();
                }
            } else {
                // Re-compile markdown
                if (activeFile && activeFile.endsWith('.md') && monacoEditor) {
                    const body = document.getElementById('preview-viewer-body');
                    const compiledHtml = compileMarkdownToHtml(monacoEditor.getValue());
                    body.innerHTML = `<div class="markdown-preview-target">${compiledHtml}</div>`;
                }
                editor.classList.add('hidden');
                preview.classList.remove('hidden');
                btn.textContent = "Show Editor";
            }
            setTimeout(() => { if (monacoEditor) monacoEditor.layout(); }, 100);
        });
    }

    // Split Editor actions
    document.getElementById('btn-split-right').addEventListener('click', () => {
        if (!monacoEditor || !activeFile) {
            toasts.warn("Split Editor", "Please open a file first to split the editor.");
            return;
        }
        
        const grid = document.getElementById('editor-grid-container');
        const rightPane = document.getElementById('editor-pane-right');
        
        grid.classList.add('split-active');
        rightPane.classList.remove('hidden');
        
        const filenameSpan = document.getElementById('right-pane-filename');
        filenameSpan.textContent = activeFile.split('/').pop();
        
        if (monacoEditorRight === null) {
            monacoEditorRight = monaco.editor.create(document.getElementById('monaco-editor-target-right'), {
                model: monacoEditor.getModel(),
                theme: currentTheme + '-monaco',
                automaticLayout: true,
                fontSize: parseInt(document.getElementById('setting-font-size').value) || 14,
                wordWrap: document.getElementById('setting-word-wrap').checked ? 'on' : 'off',
                lineNumbers: document.getElementById('setting-line-numbers').checked ? 'on' : 'off',
                minimap: { enabled: document.getElementById('setting-minimap').checked },
                cursorBlinking: 'smooth',
                cursorSmoothCaretAnimation: 'on',
                fontFamily: "'JetBrains Mono', 'Fira Code', Consolas, monospace"
            });
        } else {
            monacoEditorRight.setModel(monacoEditor.getModel());
        }
        
        toasts.success("Split Editor", "Editor split right.");
        
        // Re-layout both editors
        setTimeout(() => {
            if (monacoEditor) monacoEditor.layout();
            if (monacoEditorRight) monacoEditorRight.layout();
        }, 200);
    });

    document.getElementById('btn-close-split').addEventListener('click', () => {
        const grid = document.getElementById('editor-grid-container');
        const rightPane = document.getElementById('editor-pane-right');
        
        grid.classList.remove('split-active');
        rightPane.classList.add('hidden');
        
        toasts.info("Split Editor", "Split editor closed.");
        
        setTimeout(() => {
            if (monacoEditor) monacoEditor.layout();
        }, 200);
    });

    // Terminal Panel controls
    const bottomPanel = document.getElementById('bottom-panel-container');
    document.getElementById('btn-terminal-close').addEventListener('click', () => {
        bottomPanel.classList.add('collapsed');
        setTimeout(() => { if (monacoEditor) monacoEditor.layout(); }, 300);
    });

    document.getElementById('btn-terminal-toggle-height').addEventListener('click', () => {
        bottomPanel.classList.toggle('expanded-full');
        const icon = document.getElementById('btn-terminal-toggle-height').querySelector('i');
        if (bottomPanel.classList.contains('expanded-full')) {
            icon.setAttribute('data-lucide', 'shrink');
        } else {
            icon.setAttribute('data-lucide', 'expand');
        }
        lucide.createIcons();
        setTimeout(() => { if (monacoEditor) monacoEditor.layout(); }, 300);
    });

    document.getElementById('btn-terminal-clear').addEventListener('click', () => {
        document.getElementById('terminal-output-text').innerHTML = '<div class="terminal-welcome">Console cleared.</div>';
    });

    // Terminal/Output/Problems Tab switcher
    const tabButtons = document.querySelectorAll('.panel-tab-btn');
    tabButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            tabButtons.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            
            const targetTab = btn.dataset.tab;
            const contentPanels = document.querySelectorAll('.bottom-tab-content');
            contentPanels.forEach(panel => {
                if (panel.id === `tab-content-${targetTab}`) {
                    panel.classList.add('active');
                } else {
                    panel.classList.remove('active');
                }
            });
        });
    });

    // Terminal keydown
    setupTerminalLogic();

    // Global Search panel trigger
    const searchInput = document.getElementById('search-query-input');
    searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            performWorkspaceSearch();
        }
    });
    document.getElementById('btn-search-case').addEventListener('click', (e) => {
        e.target.classList.toggle('active');
        performWorkspaceSearch();
    });
    document.getElementById('btn-search-words').addEventListener('click', (e) => {
        e.target.classList.toggle('active');
        performWorkspaceSearch();
    });

    // Commit mock button
    document.getElementById('btn-git-commit').addEventListener('click', commitMockChanges);

    // Dropdown toggle logic
    const menuItems = document.querySelectorAll('.menu-item');
    menuItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.stopPropagation();
            // Close other dropdowns
            document.querySelectorAll('.dropdown-menu').forEach(menu => {
                if (menu.id !== `dropdown-${item.id.replace('menu-', '')}`) {
                    menu.classList.remove('show');
                }
            });
            const targetMenu = document.getElementById(`dropdown-${item.id.replace('menu-', '')}`);
            if (targetMenu) {
                targetMenu.classList.toggle('show');
            }
        });
    });

    // Close dropdowns on outside click
    window.addEventListener('click', () => {
        document.querySelectorAll('.dropdown-menu').forEach(menu => {
            menu.classList.remove('show');
        });
    });

    // Dropdown Items Handlers
    document.getElementById('dd-file-newfile').addEventListener('click', () => {
        if (!openedFolder) {
            toasts.warn("Workspace", "Please open a workspace folder first to create files.");
            openFolder();
        } else {
            createNewFileAtRoot();
        }
    });

    document.getElementById('dd-file-newfolder').addEventListener('click', () => {
        if (!openedFolder) {
            toasts.warn("Workspace", "Please open a workspace folder first to create folders.");
            openFolder();
        } else {
            createNewFolderAtRoot();
        }
    });

    document.getElementById('dd-file-open').addEventListener('click', openFolder);
    
    document.getElementById('dd-file-save').addEventListener('click', saveActiveFile);

    document.getElementById('dd-edit-find').addEventListener('click', () => {
        const searchBtn = document.getElementById('btn-nav-search');
        if (!searchBtn.classList.contains('active')) {
            searchBtn.click();
        }
        document.getElementById('search-query-input').focus();
    });

    document.getElementById('dd-view-sidebar').addEventListener('click', () => {
        const activeBtn = document.querySelector('.nav-btn.active');
        if (activeBtn) {
            activeBtn.click();
        } else {
            document.getElementById('btn-nav-explorer').click();
        }
    });

    document.getElementById('dd-view-terminal').addEventListener('click', () => {
        const bottomPanel = document.getElementById('bottom-panel-container');
        bottomPanel.classList.toggle('collapsed');
        setTimeout(() => { if (monacoEditor) monacoEditor.layout(); }, 300);
    });

    document.getElementById('dd-help-about').addEventListener('click', () => {
        showDialog("About NovaCode", "NovaCode Studio v1.0.0\nCreated using pywebview, Monaco Editor, and beautiful cosmic glassmorphic aesthetics.", "", () => {}, true);
    });

    // Welcome Screen Actions check
    const welcomeNewFileBtn = document.getElementById('btn-welcome-new-file');
    welcomeNewFileBtn.replaceWith(welcomeNewFileBtn.cloneNode(true)); // remove old listener
    document.getElementById('btn-welcome-new-file').addEventListener('click', () => {
        if (!openedFolder) {
            showDialog("Open Workspace", "You need to open a folder first to create files. Open folder now?", "", (ok) => {
                if (ok) openFolder();
            }, true);
        } else {
            createNewFileAtRoot();
        }
    });

    // Global Top Search Bar redirection
    const globalNavSearch = document.getElementById('global-nav-search');
    globalNavSearch.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            const val = globalNavSearch.value.trim();
            if (val) {
                const searchBtn = document.getElementById('btn-nav-search');
                if (!searchBtn.classList.contains('active')) {
                    searchBtn.click();
                }
                document.getElementById('search-query-input').value = val;
                performWorkspaceSearch();
            }
        }
    });

    // Auto Save functionality
    let autosaveTimer = null;
    document.getElementById('setting-autosave').addEventListener('change', (e) => {
        if (e.target.checked) {
            autosaveTimer = setInterval(() => {
                if (activeFile) {
                    const activeTab = openFiles.find(f => f.filepath === activeFile);
                    if (activeTab && activeTab.isUnsaved) {
                        saveActiveFile();
                    }
                }
            }, 3000); // Autosave every 3 seconds
            showStatusMessage("Autosave enabled (3s)");
        } else {
            if (autosaveTimer) {
                clearInterval(autosaveTimer);
                autosaveTimer = null;
            }
            showStatusMessage("Autosave disabled");
        }
        saveAppPreferences();
    });

    // Tree Filter logic
    const filterInput = document.getElementById('tree-filter-input');
    if (filterInput) {
        filterInput.addEventListener('input', (e) => {
            treeFilterQuery = e.target.value.toLowerCase().trim();
            renderTree();
        });
    }

    // Live Server Port input change
    const livePortInput = document.getElementById('setting-live-port');
    if (livePortInput) {
        livePortInput.addEventListener('change', () => {
            saveAppPreferences();
        });
    }

    // Status bar interactions
    document.getElementById('status-sync-btn').addEventListener('click', () => {
        showStatusMessage("Syncing workspace files...");
        setTimeout(() => {
            refreshWorkspace();
            showStatusMessage("Workspace synchronized with filesystem.");
        }, 800);
    });

    let currentBranchIndex = 0;
    const branches = ['main', 'dev', 'feature/ui'];
    document.getElementById('status-git-branch-info').addEventListener('click', () => {
        currentBranchIndex = (currentBranchIndex + 1) % branches.length;
        const newBranch = branches[currentBranchIndex];
        document.getElementById('status-git-branch-info').querySelector('span').textContent = newBranch;
        showStatusMessage(`Switched to branch: ${newBranch}`);
    });
}

// Recent folders list
function initRecentFolders() {
    try {
        recentFolders = JSON.parse(localStorage.getItem('novacode_recent')) || [];
        renderRecentList();
    } catch (e) {
        recentFolders = [];
    }
}

function addRecentFolder(path) {
    recentFolders = recentFolders.filter(f => f !== path);
    recentFolders.unshift(path);
    recentFolders = recentFolders.slice(0, 5); // cap at 5
    localStorage.setItem('novacode_recent', JSON.stringify(recentFolders));
    renderRecentList();
}

function renderRecentList() {
    const list = document.getElementById('welcome-recent-list');
    if (!list) return;
    
    if (recentFolders.length === 0) {
        list.innerHTML = `<div class="recent-empty">No recent folders opened.</div>`;
        return;
    }
    
    list.innerHTML = '';
    recentFolders.forEach(path => {
        const div = document.createElement('div');
        div.className = 'recent-item';
        div.textContent = path;
        div.addEventListener('click', () => {
            openFolderAtPath(path);
        });
        list.appendChild(div);
    });
}

// Workspace Loading
async function openFolder() {
    if (typeof pywebview === 'undefined' || !pywebview.api) {
        toasts.error("Backend Error", "Native Backend is not loaded yet.");
        return;
    }

    showStatusMessage("Selecting folder...");
    const res = await pywebview.api.select_folder();
    if (res && !res.error) {
        loadWorkspace(res);
    } else if (res && res.error) {
        showStatusMessage(`Error: ${res.error}`);
    } else {
        showStatusMessage("Workspace open cancelled.");
    }
}

async function openFolderAtPath(path) {
    if (typeof pywebview === 'undefined' || !pywebview.api) {
        return;
    }
    showStatusMessage(`Loading workspace: ${path}...`);
    const contents = await pywebview.api.get_dir_contents(path);
    if (contents && !contents.error) {
        loadWorkspace({
            path: path,
            name: path.split('/').pop() || path,
            contents: contents
        });
    } else {
        showStatusMessage(`Failed to open: ${contents ? contents.error : 'Unknown'}`);
        // remove from recent
        recentFolders = recentFolders.filter(f => f !== path);
        localStorage.setItem('novacode_recent', JSON.stringify(recentFolders));
        renderRecentList();
    }
}

function loadWorkspace(workspaceData) {
    openedFolder = workspaceData;
    terminalCwd = workspaceData.path;
    document.getElementById('terminal-prompt-str').textContent = terminalCwd + '>';
    
    // Enable explorer buttons
    document.getElementById('btn-explorer-new-file').disabled = false;
    document.getElementById('btn-explorer-new-folder').disabled = false;
    document.getElementById('btn-explorer-refresh').disabled = false;
    document.getElementById('global-nav-search').disabled = false;

    // Reset Tree State
    folderContents.clear();
    expandedFolders.clear();
    folderContents.set(workspaceData.path, workspaceData.contents);
    expandedFolders.add(workspaceData.path); // expand root by default

    // Display title & sidebar
    document.getElementById('workspace-name-display').textContent = workspaceData.name.toUpperCase();
    document.getElementById('app-title-text').textContent = `NovaCode Studio - ${workspaceData.path}`;

    renderTree();
    addRecentFolder(workspaceData.path);
    showStatusMessage(`Workspace opened: ${workspaceData.path}`);
    
    // Auto-open terminal on folder load
    const bottomPanel = document.getElementById('bottom-panel-container');
    bottomPanel.classList.remove('collapsed');
    
    updateGitMockStatus();
    saveWorkspaceState();
    
    setTimeout(() => { if (monacoEditor) monacoEditor.layout(); }, 300);
}

async function refreshWorkspace() {
    if (!openedFolder) return;
    showStatusMessage("Refreshing workspace...");
    
    // Refresh all expanded directories
    for (const dirPath of expandedFolders) {
        const contents = await pywebview.api.get_dir_contents(dirPath);
        if (contents && !contents.error) {
            folderContents.set(dirPath, contents);
        }
    }
    
    renderTree();
    showStatusMessage("Workspace refreshed.");
}

// Filter helper functions
function matchesFilter(name, query) {
    if (!query) return true;
    if (query.startsWith('*.')) {
        const ext = query.substring(2);
        return name.toLowerCase().endsWith('.' + ext);
    }
    return name.toLowerCase().includes(query);
}

function hasMatchingDescendant(dirPath, query) {
    const items = folderContents.get(dirPath) || [];
    for (const item of items) {
        if (!item.is_directory) {
            if (matchesFilter(item.name, query)) return true;
        } else {
            if (matchesFilter(item.name, query)) return true;
            if (hasMatchingDescendant(item.path, query)) return true;
        }
    }
    return false;
}

// Tree Builder (Recursive)
function renderTree() {
    const container = document.getElementById('file-tree-root');
    const filterContainer = document.getElementById('tree-filter-container');
    if (!openedFolder) {
        if (filterContainer) filterContainer.style.display = 'none';
        container.innerHTML = `
            <div class="empty-tree-state">
                <p>You have not opened a workspace yet.</p>
                <button class="btn btn-primary" id="btn-open-folder-tree">Open Folder</button>
            </div>
        `;
        document.getElementById('btn-open-folder-tree').addEventListener('click', openFolder);
        return;
    }
    if (filterContainer) filterContainer.style.display = 'block';

    container.innerHTML = '';
    const treeHTML = buildTreeHTML(openedFolder.path, 0);
    container.appendChild(treeHTML);
}

function buildTreeHTML(dirPath, depth) {
    const fragment = document.createDocumentFragment();
    const items = folderContents.get(dirPath) || [];

    for (const item of items) {
        // If filter query is active, check if this item should be visible
        if (treeFilterQuery) {
            if (item.is_directory) {
                const matchesSelf = matchesFilter(item.name, treeFilterQuery);
                const matchesNested = hasMatchingDescendant(item.path, treeFilterQuery);
                if (!matchesSelf && !matchesNested) {
                    continue;
                }
            } else {
                if (!matchesFilter(item.name, treeFilterQuery)) {
                    continue;
                }
            }
        }

        const itemWrapper = document.createElement('div');
        itemWrapper.className = 'tree-item';
        
        const nodeEl = document.createElement('div');
        nodeEl.className = 'tree-node';
        if (item.path === activeFile) {
            nodeEl.classList.add('active-file');
        }
        nodeEl.style.paddingLeft = `${6 + depth * 12}px`;
        
        // Differentiate files and folders
        nodeEl.addEventListener('click', () => handleNodeClick(item));
        nodeEl.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            handleNodeContextMenu(e, item);
        });

        // Chevron Arrow for Directory
        const arrowEl = document.createElement('span');
        arrowEl.className = 'node-arrow';
        const isExpanded = item.is_directory && (expandedFolders.has(item.path) || (treeFilterQuery && hasMatchingDescendant(item.path, treeFilterQuery)));
        if (item.is_directory) {
            arrowEl.innerHTML = `<i data-lucide="chevron-right"></i>`;
            if (isExpanded) {
                arrowEl.classList.add('expanded');
            }
        }
        nodeEl.appendChild(arrowEl);

        // Icon
        const iconEl = document.createElement('span');
        iconEl.className = 'node-icon';
        const fileExt = item.name.split('.').pop().toLowerCase();
        let iconName = 'file';
        let iconClass = 'icon-file';
        
        if (item.is_directory) {
            iconName = isExpanded ? 'folder-open' : 'folder';
            iconClass = 'icon-folder';
        } else {
            if (fileExt === 'html') { iconName = 'code-2'; iconClass = 'icon-html'; }
            else if (fileExt === 'css') { iconName = 'hash'; iconClass = 'icon-css'; }
            else if (['js', 'jsx'].includes(fileExt)) { iconName = 'file-code-2'; iconClass = 'icon-js'; }
            else if (['ts', 'tsx'].includes(fileExt)) { iconName = 'file-code'; iconClass = 'icon-ts'; }
            else if (fileExt === 'py') { iconName = 'terminal'; iconClass = 'icon-py'; }
            else if (fileExt === 'json') { iconName = 'braces'; iconClass = 'icon-json'; }
            else if (fileExt === 'md') { iconName = 'file-text'; iconClass = 'icon-md'; }
        }
        iconEl.innerHTML = `<i data-lucide="${iconName}" class="${iconClass}"></i>`;
        nodeEl.appendChild(iconEl);

        // Name text with match highlighting
        const nameEl = document.createElement('span');
        nameEl.className = 'node-name';
        if (treeFilterQuery && matchesFilter(item.name, treeFilterQuery)) {
            const queryForRegex = treeFilterQuery.startsWith('*.') ? treeFilterQuery.substring(2) : treeFilterQuery;
            const regex = new RegExp(`(${escapeRegex(queryForRegex)})`, 'gi');
            nameEl.innerHTML = item.name.replace(regex, '<mark class="filter-highlight">$1</mark>');
        } else {
            nameEl.textContent = item.name;
        }
        nodeEl.appendChild(nameEl);

        itemWrapper.appendChild(nodeEl);

        // Render Sub-folder if expanded
        if (item.is_directory && isExpanded) {
            const subTreeEl = buildTreeHTML(item.path, depth + 1);
            itemWrapper.appendChild(subTreeEl);
        }

        fragment.appendChild(itemWrapper);
    }
    
    setTimeout(() => lucide.createIcons({ attrs: { class: 'lucide' } }), 0);
    return fragment;
}

async function handleNodeClick(item) {
    if (item.is_directory) {
        if (expandedFolders.has(item.path)) {
            expandedFolders.delete(item.path);
            renderTree();
        } else {
            expandedFolders.add(item.path);
            // Fetch contents
            showStatusMessage(`Reading directory ${item.name}...`);
            const contents = await pywebview.api.get_dir_contents(item.path);
            if (contents && !contents.error) {
                folderContents.set(item.path, contents);
            }
            renderTree();
        }
    } else {
        openFile(item.path);
    }
}

let activeContextMenuNode = null;

function handleNodeContextMenu(e, item) {
    e.preventDefault();
    e.stopPropagation();
    
    activeContextMenuNode = item;
    
    const menuEl = document.getElementById('context-menu');
    if (!menuEl) return;
    
    menuEl.innerHTML = '';
    
    if (item.is_directory) {
        menuEl.innerHTML = `
            <div class="context-menu-item" id="ctx-new-file"><i data-lucide="file-plus"></i> New File...</div>
            <div class="context-menu-item" id="ctx-new-folder"><i data-lucide="folder-plus"></i> New Folder...</div>
            <div class="context-menu-separator"></div>
            <div class="context-menu-item" id="ctx-rename"><i data-lucide="edit-3"></i> Rename...</div>
            <div class="context-menu-item" id="ctx-delete" style="color: #ff5252;"><i data-lucide="trash-2"></i> Delete</div>
        `;
    } else {
        menuEl.innerHTML = `
            <div class="context-menu-item" id="ctx-open"><i data-lucide="file-text"></i> Open File</div>
            <div class="context-menu-item" id="ctx-open-split"><i data-lucide="columns"></i> Open to Side</div>
            <div class="context-menu-separator"></div>
            <div class="context-menu-item" id="ctx-rename"><i data-lucide="edit-3"></i> Rename...</div>
            <div class="context-menu-item" id="ctx-delete" style="color: #ff5252;"><i data-lucide="trash-2"></i> Delete</div>
        `;
    }
    
    menuEl.classList.remove('hidden');
    
    const menuWidth = 160;
    const menuHeight = item.is_directory ? 140 : 140;
    
    let left = e.clientX;
    let top = e.clientY;
    
    if (left + menuWidth > window.innerWidth) {
        left = window.innerWidth - menuWidth - 8;
    }
    if (top + menuHeight > window.innerHeight) {
        top = window.innerHeight - menuHeight - 8;
    }
    
    menuEl.style.left = `${left}px`;
    menuEl.style.top = `${top}px`;
    
    lucide.createIcons();
    
    // Bind context menu items
    if (item.is_directory) {
        document.getElementById('ctx-new-file').addEventListener('click', () => createNewFileInFolder(item.path));
        document.getElementById('ctx-new-folder').addEventListener('click', () => createNewFolderInFolder(item.path));
    } else {
        document.getElementById('ctx-open').addEventListener('click', () => openFile(item.path));
        document.getElementById('ctx-open-split').addEventListener('click', () => {
            openFile(item.path).then(() => {
                const rightSplitBtn = document.getElementById('btn-split-right');
                if (rightSplitBtn) rightSplitBtn.click();
            });
        });
    }
    
    document.getElementById('ctx-rename').addEventListener('click', () => renamePath(item.path, item.name));
    document.getElementById('ctx-delete').addEventListener('click', () => {
        showDialog("Delete Item", `Are you sure you want to delete "${item.name}"?`, "", (confirmed) => {
            if (confirmed) {
                deleteFileOrFolder(item.path);
            }
        }, true);
    });
}

async function deleteFileOrFolder(path) {
    showStatusMessage(`Deleting ${path}...`);
    const res = await api.deletePath(path);
    if (res && res.success) {
        showStatusMessage("Item deleted successfully.");
        toasts.success("Deleted", `"${path.split('/').pop()}" has been deleted.`);
        // Close if open in tab
        closeTab(path, true);
        refreshWorkspace();
    } else {
        toasts.error("Delete Error", res ? res.error : "Unknown error");
    }
}

function createNewFileAtRoot() {
    if (!openedFolder) return;
    // Ask folder to create in (defaults to root)
    showDialog("Create New File", "Enter file name (e.g. script.js):", "", async (filename) => {
        if (!filename) return;
        showStatusMessage(`Creating file ${filename}...`);
        const res = await api.createFile(openedFolder.path, filename);
        if (res && res.success) {
            showStatusMessage(`File ${filename} created.`);
            toasts.success("File Created", `"${filename}" has been created.`);
            await refreshWorkspace();
            openFile(res.path);
        } else {
            toasts.error("File Creation Error", res ? res.error : "Unknown error");
        }
    });
}

function createNewFolderAtRoot() {
    if (!openedFolder) return;
    showDialog("Create New Directory", "Enter directory name:", "", async (dirname) => {
        if (!dirname) return;
        showStatusMessage(`Creating directory ${dirname}...`);
        const res = await api.createDirectory(openedFolder.path, dirname);
        if (res && res.success) {
            showStatusMessage(`Directory ${dirname} created.`);
            toasts.success("Folder Created", `Directory "${dirname}" has been created.`);
            refreshWorkspace();
        } else {
            toasts.error("Folder Creation Error", res ? res.error : "Unknown error");
        }
    });
}

// File loading & Tabs Management
async function openFile(filepath) {
    if (!monacoEditor) return;
    
    const ext = filepath.split('.').pop().toLowerCase();
    const isImage = ['png', 'jpg', 'jpeg', 'gif', 'svg'].includes(ext);
    const isMarkdown = ext === 'md';
    
    // Check if file is already open
    let tab = openFiles.find(f => f.filepath === filepath);
    
    if (!tab) {
        showStatusMessage(`Opening ${filepath.split('/').pop()}...`);
        let fileData;
        if (isImage) {
            fileData = await api.readFileBase64(filepath);
        } else {
            fileData = await api.readFile(filepath);
        }
        
        if (fileData && fileData.error) {
            showStatusMessage(`Error: ${fileData.error}`);
            toasts.error("Open File Error", fileData.error);
            return;
        }
        
        tab = {
            filepath: filepath,
            name: fileData.name,
            originalContent: fileData.content,
            isUnsaved: false
        };
        openFiles.push(tab);
    }
    
    activeFile = filepath;
    
    // Update active state in explorer tree
    renderTree();
    
    // Update tabs bar UI
    updateTabsUI();

    // Default: show editor, hide preview container
    document.getElementById('monaco-editor-target').classList.remove('hidden');
    document.getElementById('preview-viewer-container').classList.add('hidden');
    document.getElementById('welcome-screen-view').classList.add('hidden');

    if (isImage) {
        const body = document.getElementById('preview-viewer-body');
        const imgExt = ext === 'svg' ? 'svg+xml' : ext;
        body.innerHTML = `<img src="data:image/${imgExt};base64,${tab.originalContent}" class="image-preview-target" id="image-preview-element">`;
        document.getElementById('preview-title-text').textContent = `Preview - ${tab.name}`;
        
        document.getElementById('monaco-editor-target').classList.add('hidden');
        document.getElementById('preview-viewer-container').classList.remove('hidden');
        document.getElementById('btn-preview-toggle-editor').classList.add('hidden'); // no editor for image
        
        showStatusMessage(`Previewing image ${tab.name}`);
        generateBreadcrumbs();
        syncState();
        return;
    }

    // Map extension to Monaco language ID
    const langMap = {
        'py': 'python',
        'js': 'javascript',
        'ts': 'typescript',
        'html': 'html',
        'css': 'css',
        'json': 'json',
        'md': 'markdown'
    };
    const language = langMap[ext] || 'plaintext';

    // Create or retrieve Monaco model
    let model = monaco.editor.getModels().find(m => m.uri.toString() === `file:///${filepath}`);
    if (!model) {
        const uri = monaco.Uri.file(filepath);
        model = monaco.editor.createModel(tab.originalContent, language, uri);
    }
    
    monacoEditor.setModel(model);
    monacoEditor.focus();
    
    // Update Status Bar info
    document.getElementById('status-editor-lang').textContent = model.getLanguageId().toUpperCase();
    showStatusMessage(`Editing ${tab.name}`);

    if (isMarkdown) {
        const body = document.getElementById('preview-viewer-body');
        const compiledHtml = compileMarkdownToHtml(tab.originalContent);
        body.innerHTML = `<div class="markdown-preview-target">${compiledHtml}</div>`;
        document.getElementById('preview-title-text').textContent = `Preview - ${tab.name}`;
        
        document.getElementById('btn-preview-toggle-editor').classList.remove('hidden');
        document.getElementById('btn-preview-toggle-editor').textContent = "Show Editor";
        
        // Show markdown preview by default!
        document.getElementById('monaco-editor-target').classList.add('hidden');
        document.getElementById('preview-viewer-container').classList.remove('hidden');
    }
    
    // Breadcrumbs
    generateBreadcrumbs();
    syncState();
    saveWorkspaceState();
}

function compileMarkdownToHtml(md) {
    if (!md) return '';
    let html = md;
    
    // Escaping html first to prevent XSS
    html = escapeHtml(html);
    
    // Headings
    html = html.replace(/^### (.*$)/gim, '<h3>$1</h3>');
    html = html.replace(/^## (.*$)/gim, '<h2>$1</h2>');
    html = html.replace(/^# (.*$)/gim, '<h1>$1</h1>');
    
    // Bold
    html = html.replace(/\*\*(.*)\*\*/gim, '<strong>$1</strong>');
    
    // Code blocks
    html = html.replace(/```([\s\S]*?)```/gim, '<pre><code>$1</code></pre>');
    
    // Inline code
    html = html.replace(/`([^`]+)`/gim, '<code>$1</code>');
    
    // Lists
    html = html.replace(/^\- (.*$)/gim, '<li>$1</li>');
    html = html.replace(/(<li>.*<\/li>)/gim, '<ul>$1</ul>');
    
    // Paragraphs (split by double newline and wrap in p if not a list/heading/code)
    const blocks = html.split(/\n\n+/);
    html = blocks.map(block => {
        const trimmed = block.trim();
        if (trimmed.startsWith('<h') || trimmed.startsWith('<ul') || trimmed.startsWith('<pre') || trimmed.startsWith('<li')) {
            return block;
        }
        return `<p>${block.replace(/\n/g, '<br>')}</p>`;
    }).join('\n');
    
    return html;
}

function generateBreadcrumbs() {
    const bar = document.getElementById('breadcrumbs-bar');
    if (!bar) return;
    bar.innerHTML = '';
    
    if (!activeFile || !openedFolder) {
        bar.style.display = 'none';
        return;
    }
    bar.style.display = 'flex';
    
    const rootPath = openedFolder.path;
    const activeRelPath = activeFile.replace(rootPath + '/', '');
    const parts = activeRelPath.split('/');
    
    // Add workspace root folder first
    const rootNode = document.createElement('div');
    rootNode.className = 'breadcrumb-item';
    rootNode.innerHTML = `
        <span class="breadcrumb-icon"><i data-lucide="folder"></i></span>
        <span>${openedFolder.name}</span>
    `;
    rootNode.addEventListener('click', () => {
        // Expand and scroll workspace
        const explorerBtn = document.getElementById('btn-nav-explorer');
        if (explorerBtn && !explorerBtn.classList.contains('active')) {
            explorerBtn.click();
        }
    });
    bar.appendChild(rootNode);
    
    let currentAccumulatedPath = rootPath;
    
    parts.forEach((part, idx) => {
        // Add arrow
        const arrow = document.createElement('span');
        arrow.className = 'breadcrumb-arrow';
        arrow.innerHTML = `<i data-lucide="chevron-right"></i>`;
        bar.appendChild(arrow);
        
        currentAccumulatedPath += '/' + part;
        const isLast = idx === parts.length - 1;
        const pathRef = currentAccumulatedPath;
        
        const item = document.createElement('div');
        item.className = 'breadcrumb-item';
        
        if (isLast) {
            const ext = part.split('.').pop().toLowerCase();
            let iconName = 'file';
            if (ext === 'html') iconName = 'code-2';
            else if (ext === 'css') iconName = 'hash';
            else if (['js', 'jsx'].includes(ext)) iconName = 'file-code-2';
            else if (ext === 'py') iconName = 'terminal';
            else if (ext === 'md') iconName = 'file-text';
            
            item.innerHTML = `
                <span class="breadcrumb-icon"><i data-lucide="${iconName}"></i></span>
                <span>${part}</span>
            `;
        } else {
            item.innerHTML = `
                <span class="breadcrumb-icon"><i data-lucide="folder"></i></span>
                <span>${part}</span>
            `;
            // Folder dropdown on click
            item.addEventListener('click', async (e) => {
                e.stopPropagation();
                // Close existing dropdowns
                document.querySelectorAll('.breadcrumb-dropdown').forEach(d => d.remove());
                
                const dropdown = document.createElement('div');
                dropdown.className = 'breadcrumb-dropdown';
                
                // Get folder contents
                const contents = await api.getDirContents(pathRef);
                if (contents && !contents.error) {
                    contents.forEach(child => {
                        const row = document.createElement('div');
                        row.className = 'dropdown-item';
                        row.innerHTML = child.name;
                        row.addEventListener('click', () => {
                            if (child.is_directory) {
                                expandedFolders.add(child.path);
                                renderTree();
                            } else {
                                openFile(child.path);
                            }
                            dropdown.remove();
                        });
                        dropdown.appendChild(row);
                    });
                }
                
                // Position dropdown
                const rect = item.getBoundingClientRect();
                dropdown.style.top = `${rect.bottom + window.scrollY + 4}px`;
                dropdown.style.left = `${rect.left + window.scrollX}px`;
                document.body.appendChild(dropdown);
                
                // Dismiss dropdown
                window.addEventListener('click', function closeDD() {
                    dropdown.remove();
                    window.removeEventListener('click', closeDD);
                });
            });
        }
        
        bar.appendChild(item);
    });
    
    lucide.createIcons();
}

function updateTabsUI() {
    const tabsList = document.getElementById('tabs-list');
    tabsList.innerHTML = '';
    
    openFiles.forEach(file => {
        const tabEl = document.createElement('div');
        tabEl.className = 'tab';
        if (file.filepath === activeFile) {
            tabEl.classList.add('active');
        }
        if (file.isUnsaved) {
            tabEl.classList.add('unsaved');
        }
        
        // Icon
        const ext = file.name.split('.').pop().toLowerCase();
        let iconName = 'file';
        let iconClass = 'icon-file';
        if (ext === 'html') { iconName = 'code-2'; iconClass = 'icon-html'; }
        else if (ext === 'css') { iconName = 'hash'; iconClass = 'icon-css'; }
        else if (['js', 'jsx'].includes(ext)) { iconName = 'file-code-2'; iconClass = 'icon-js'; }
        else if (['ts', 'tsx'].includes(ext)) { iconName = 'file-code'; iconClass = 'icon-ts'; }
        else if (ext === 'py') { iconName = 'terminal'; iconClass = 'icon-py'; }
        else if (ext === 'json') { iconName = 'braces'; iconClass = 'icon-json'; }
        else if (ext === 'md') { iconName = 'file-text'; iconClass = 'icon-md'; }
        
        const iconContainer = document.createElement('span');
        iconContainer.innerHTML = `<i data-lucide="${iconName}" class="${iconClass} tab-icon"></i>`;
        tabEl.appendChild(iconContainer);
        
        // Name
        const nameEl = document.createElement('span');
        nameEl.textContent = file.name;
        tabEl.appendChild(nameEl);
        
        // Close Button
        const closeBtn = document.createElement('span');
        closeBtn.className = 'tab-close';
        closeBtn.innerHTML = `<i data-lucide="x"></i>`;
        closeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            closeTab(file.filepath);
        });
        tabEl.appendChild(closeBtn);
        
        // Tab switch click
        tabEl.addEventListener('click', () => {
            openFile(file.filepath);
        });
        
        tabsList.appendChild(tabEl);
    });
    
    lucide.createIcons();
}

async function closeTab(filepath, force = false) {
    const fileIndex = openFiles.findIndex(f => f.filepath === filepath);
    if (fileIndex === -1) return;
    
    const file = openFiles[fileIndex];
    if (file.isUnsaved && !force) {
        showThreeButtonDialog(
            "Unsaved Changes",
            `Do you want to save the changes you made to "${file.name}"?`,
            async () => {
                activeFile = filepath;
                await saveActiveFile();
                closeTab(filepath, true);
            },
            () => {
                closeTab(filepath, true);
            },
            () => {
                // Cancel (do nothing)
            }
        );
        return;
    }
    
    // Remove Monaco model if needed
    const model = monaco.editor.getModels().find(m => m.uri.toString() === `file:///${filepath}`);
    if (model) {
        model.dispose();
    }
    
    openFiles.splice(fileIndex, 1);
    
    if (activeFile === filepath) {
        if (openFiles.length > 0) {
            const nextActive = openFiles[openFiles.length - 1];
            openFile(nextActive.filepath);
        } else {
            activeFile = null;
            // Show Welcome Screen
            document.getElementById('monaco-editor-target').classList.add('hidden');
            document.getElementById('welcome-screen-view').classList.remove('hidden');
            document.getElementById('app-title-text').textContent = openedFolder ? `NovaCode Studio - ${openedFolder.path}` : 'NovaCode Studio - Start';
            renderTree();
            generateBreadcrumbs();
        }
    } else {
        updateTabsUI();
    }
    
    updateGitMockStatus();
    syncState();
    saveWorkspaceState();
}

async function saveActiveFile() {
    if (!activeFile || !monacoEditor) return;
    
    const tab = openFiles.find(f => f.filepath === activeFile);
    if (!tab) return;
    
    const content = monacoEditor.getValue();
    showStatusMessage(`Saving ${tab.name}...`);
    
    const res = await api.writeFile(activeFile, content);
    if (res && res.success) {
        tab.originalContent = content;
        tab.isUnsaved = false;
        updateTabsUI();
        updateGitMockStatus();
        showStatusMessage(`File ${tab.name} saved successfully.`);
        toasts.success("Saved", `"${tab.name}" has been saved.`);
    } else {
        toasts.error("Save Error", res ? res.error : "Unknown error");
        showStatusMessage("Save failed.");
    }
}

// Terminal Shell logic
function setupTerminalLogic() {
    const terminalInput = document.getElementById('terminal-input-box');
    const terminalOutput = document.getElementById('terminal-output-text');
    const terminalPrompt = document.getElementById('terminal-prompt-str');

    terminalInput.addEventListener('keydown', async (e) => {
        if (e.key === 'Enter') {
            const cmd = terminalInput.value.trim();
            if (!cmd) return;
            
            terminalInput.value = '';
            
            // Append command echo
            const echoEl = document.createElement('div');
            echoEl.className = 'terminal-input-line';
            echoEl.innerHTML = `<span class="terminal-prompt">${escapeHtml(terminalPrompt.textContent)}</span><span class="terminal-command-echo">${escapeHtml(cmd)}</span>`;
            terminalOutput.appendChild(echoEl);
            
            // Local Commands parsing
            if (cmd === 'clear' || cmd === 'cls') {
                terminalOutput.innerHTML = '<div class="terminal-welcome">Console cleared.</div>';
                return;
            }
            
            if (cmd.startsWith('cd ')) {
                const targetDir = cmd.substring(3).trim();
                let newCwd = targetDir;
                
                if (targetDir === '..') {
                    const parts = terminalCwd.split('/');
                    parts.pop();
                    newCwd = parts.join('/') || '/';
                } else if (!targetDir.includes(':') && !targetDir.startsWith('/')) {
                    newCwd = terminalCwd + '/' + targetDir;
                }
                
                // Let backend evaluate command structure and verify folder
                const verify = await pywebview.api.execute_command(`cd "${newCwd}" && cd`, terminalCwd);
                if (verify.error || verify.returncode !== 0) {
                    const errEl = document.createElement('div');
                    errEl.className = 'terminal-command-error';
                    errEl.textContent = `The directory "${targetDir}" is invalid or does not exist.`;
                    terminalOutput.appendChild(errEl);
                } else {
                    terminalCwd = newCwd.replace(/\\/g, '/');
                    terminalPrompt.textContent = terminalCwd + '>';
                }
                terminalOutput.scrollTop = terminalOutput.scrollHeight;
                return;
            }
            
            // Python execution
            showStatusMessage(`Executing: ${cmd}`);
            const res = await pywebview.api.execute_command(cmd, terminalCwd);
            showStatusMessage("Command complete.");
            
            if (res.error) {
                const errDiv = document.createElement('div');
                errDiv.className = 'terminal-command-error';
                errDiv.textContent = res.error;
                terminalOutput.appendChild(errDiv);
            } else {
                if (res.stdout) {
                    const outDiv = document.createElement('div');
                    outDiv.textContent = res.stdout;
                    terminalOutput.appendChild(outDiv);
                }
                if (res.stderr) {
                    const errDiv = document.createElement('div');
                    errDiv.className = 'terminal-command-error';
                    errDiv.textContent = res.stderr;
                    terminalOutput.appendChild(errDiv);
                }
                if (!res.stdout && !res.stderr) {
                    const okDiv = document.createElement('div');
                    okDiv.style.opacity = 0.5;
                    okDiv.textContent = `Command exited with status ${res.returncode}`;
                    terminalOutput.appendChild(okDiv);
                }
            }
            
            terminalOutput.scrollTop = terminalOutput.scrollHeight;
        }
    });
}

// Global Workspace Search
async function performWorkspaceSearch() {
    if (!openedFolder) return;
    
    const query = document.getElementById('search-query-input').value.trim();
    const resultsContainer = document.getElementById('search-results-list');
    
    if (!query) {
        resultsContainer.innerHTML = `<div class="empty-search-state">Type a query to search across files.</div>`;
        return;
    }
    
    resultsContainer.innerHTML = `<div class="empty-search-state">Searching...</div>`;
    
    const caseSensitive = document.getElementById('btn-search-case').classList.contains('active');
    const wholeWord = document.getElementById('btn-search-words').classList.contains('active');
    
    const res = await pywebview.api.search_in_folder(openedFolder.path, query, caseSensitive, wholeWord);
    
    if (res.error) {
        resultsContainer.innerHTML = `<div class="empty-search-state text-error">${res.error}</div>`;
        return;
    }
    
    if (res.results.length === 0) {
        resultsContainer.innerHTML = `<div class="empty-search-state">No matches found.</div>`;
        return;
    }
    
    resultsContainer.innerHTML = '';
    
    res.results.forEach(match => {
        const item = document.createElement('div');
        item.className = 'search-match-item';
        
        // Relative file path displaying
        const relPath = match.filepath.replace(openedFolder.path + '/', '');
        
        const fileDiv = document.createElement('div');
        fileDiv.className = 'search-match-file';
        fileDiv.textContent = `${match.filename} (${relPath}:${match.line_number})`;
        item.appendChild(fileDiv);
        
        // Mark match in code line
        const codeDiv = document.createElement('div');
        codeDiv.className = 'search-match-line';
        
        // basic highlight replacement
        const regex = new RegExp(`(${escapeRegex(query)})`, caseSensitive ? 'g' : 'gi');
        const highlighted = escapeHtml(match.line_content).replace(regex, '<mark>$1</mark>');
        codeDiv.innerHTML = highlighted;
        
        item.appendChild(codeDiv);
        
        item.addEventListener('click', () => {
            openFile(match.filepath).then(() => {
                // Focus and navigate cursor in Monaco
                if (monacoEditor) {
                    monacoEditor.setPosition({ lineNumber: match.line_number, column: 1 });
                    monacoEditor.revealLineInCenter(match.line_number);
                }
            });
        });
        
        resultsContainer.appendChild(item);
    });
}

// Git Mock logic
function updateGitMockStatus() {
    const gitChangesContainer = document.getElementById('git-changes-container');
    const badge = document.getElementById('git-changes-count');
    
    const unsavedFiles = openFiles.filter(f => f.isUnsaved);
    badge.textContent = unsavedFiles.length;
    
    if (unsavedFiles.length === 0) {
        gitChangesContainer.innerHTML = `<div class="git-empty-state">No changes detected in workspace.</div>`;
        return;
    }
    
    gitChangesContainer.innerHTML = '';
    unsavedFiles.forEach(file => {
        const div = document.createElement('div');
        div.className = 'git-change-item';
        
        const info = document.createElement('div');
        info.className = 'git-file-info';
        info.innerHTML = `<i data-lucide="file-code-2" class="icon-js"></i><span class="git-file-name">${file.name}</span>`;
        div.appendChild(info);
        
        const status = document.createElement('span');
        status.className = 'git-status-indicator modified';
        status.textContent = 'M';
        div.appendChild(status);
        
        div.addEventListener('click', () => {
            openFile(file.filepath);
        });
        
        gitChangesContainer.appendChild(div);
    });
    
    lucide.createIcons();
}

async function commitMockChanges() {
    const unsavedFiles = openFiles.filter(f => f.isUnsaved);
    const msg = document.getElementById('git-commit-message').value.trim();
    
    if (unsavedFiles.length === 0) {
        alert("Nothing to commit. Edit files to create modifications.");
        return;
    }
    
    if (!msg) {
        alert("Please enter a commit message first.");
        return;
    }
    
    // Save all unsaved files
    showStatusMessage("Committing modifications...");
    for (const file of unsavedFiles) {
        await saveActiveFile();
    }
    
    // Fake commit
    alert(`Successfully committed ${unsavedFiles.length} file(s) with message:\n"${msg}"`);
    document.getElementById('git-commit-message').value = '';
    updateGitMockStatus();
    showStatusMessage("Git commit successful.");
}

// Theme applier
function applyTheme(themeName) {
    document.body.className = '';
    document.body.classList.add(`theme-${themeName}`);
    currentTheme = themeName;
    
    // Sync Monaco Theme
    if (monacoEditor) {
        monaco.editor.setTheme(`${themeName}-monaco`);
    }
    
    showStatusMessage(`Applied theme: ${themeName.toUpperCase()}`);
}

// Dialog input overlay bindings
let dialogCallback = null;
function showDialog(title, description, defaultValue, callback, isConfirmOnly = false) {
    document.getElementById('dialog-title-text').textContent = title;
    document.getElementById('dialog-body-desc').textContent = description;
    
    const inputEl = document.getElementById('dialog-text-input');
    if (isConfirmOnly) {
        inputEl.classList.add('hidden');
    } else {
        inputEl.classList.remove('hidden');
        inputEl.value = defaultValue || '';
    }
    
    document.getElementById('dialog-overlay-wrapper').classList.remove('hidden');
    if (!isConfirmOnly) {
        inputEl.focus();
    }
    
    dialogCallback = (val) => {
        if (isConfirmOnly) {
            callback(val !== null);
        } else {
            callback(val);
        }
    };
}

function hideDialog() {
    document.getElementById('dialog-overlay-wrapper').classList.add('hidden');
    document.getElementById('btn-dialog-extra').classList.add('hidden');
    document.getElementById('btn-dialog-confirm').textContent = "Confirm";
    document.getElementById('btn-dialog-cancel').textContent = "Cancel";
    dialogCallback = null;
}

document.getElementById('btn-dialog-confirm').addEventListener('click', () => {
    if (dialogCallback) {
        const inputEl = document.getElementById('dialog-text-input');
        const confirmBtn = document.getElementById('btn-dialog-confirm');
        if (confirmBtn.textContent === "Save") {
            dialogCallback('confirm');
        } else if (inputEl.classList.contains('hidden')) {
            dialogCallback(true);
        } else {
            dialogCallback(inputEl.value);
        }
    }
    hideDialog();
});

document.getElementById('btn-dialog-extra').addEventListener('click', () => {
    if (dialogCallback) {
        dialogCallback('extra');
    }
    hideDialog();
});

document.getElementById('btn-dialog-cancel').addEventListener('click', () => {
    if (dialogCallback) dialogCallback(null);
    hideDialog();
});
document.getElementById('btn-dialog-close').addEventListener('click', () => {
    if (dialogCallback) dialogCallback(null);
    hideDialog();
});

// Status bar logger helper
function showStatusMessage(msg) {
    document.getElementById('status-center-message').textContent = msg;
    
    // Append to Output log as well
    const outputLog = document.getElementById('output-screen-log');
    if (outputLog) {
        outputLog.textContent += `\n[${new Date().toLocaleTimeString()}] ${msg}`;
        outputLog.scrollTop = outputLog.scrollHeight;
    }
}

// Add this helper function and call it via UI if needed
async function runAssistant() {
    if (!monacoEditor || !activeFile) return;
    
    const code = monacoEditor.getValue();
    const result = await api.suggestFix(code);
    
    if (result && result.suggestion) {
        showDialog("Apply AI Fix", `${result.message}\n\nApply fix?`, "", (confirmed) => {
            if (confirmed) {
                monacoEditor.setValue(result.suggestion);
                toasts.success("AI Assistant", "Code fix applied successfully.");
            }
        }, true);
    } else {
        toasts.info("AI Assistant", "No automatic fixes found.");
        showStatusMessage("No automatic fixes found.");
    }
}

// Bind to a button or keyboard shortcut (Ctrl+I)
window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key === 'i') {
        e.preventDefault();
        runAssistant();
    }
});

// Plugin Logic
document.getElementById('btn-plugin-install').addEventListener('click', async () => {
    const progress = document.getElementById('plugin-progress');
    const fill = document.getElementById('progress-fill');
    progress.classList.remove('hidden');
    
    // Trigger training
    await api.trainAi();
    
    for (let i = 0; i <= 100; i += 20) {
        fill.style.width = i + '%';
        await new Promise(r => setTimeout(r, 2000));
    }
    
    document.getElementById('btn-plugin-install').classList.add('hidden');
    document.getElementById('btn-plugin-uninstall').classList.remove('hidden');
    document.getElementById('btn-plugin-toggle').classList.remove('hidden');
    toasts.success("AI Assistant", "AI Assistant plugin installed and active.");
    showStatusMessage("AI Assistant training... please wait.");
    createAIChatWindow();
});

function createAIChatWindow() {
    const chat = document.createElement('div');
    chat.className = 'ai-chat-window';
    chat.innerHTML = `
        <div class="ai-chat-header"><span>AI Assistant</span><button onclick="this.parentElement.parentElement.remove()">×</button></div>
        <div class="ai-chat-messages" id="ai-messages"></div>
        <div class="ai-chat-input"><input type="text" id="ai-input" placeholder="Ask to fix code..."></div>
    `;
    document.body.appendChild(chat);
    document.getElementById('ai-input').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') handleAIChat(e.target.value);
    });
}

async function handleAIChat(query) {
    const msgArea = document.getElementById('ai-messages');
    msgArea.innerHTML += `<div><b>You:</b> ${query}</div>`;
    const res = await api.suggestFix(monacoEditor ? monacoEditor.getValue() : "");
    if (res && res.suggestion) {
        msgArea.innerHTML += `<div><b>AI:</b> Fixed your code!</div>`;
        toasts.success("AI Fixed Code", "Applied automatic correction.");
        monacoEditor.setValue(res.suggestion);
    } else {
        msgArea.innerHTML += `<div><b>AI:</b> No automatic fixes found.</div>`;
        toasts.info("AI Assistant", "No automatic fixes found.");
    }
    msgArea.scrollTop = msgArea.scrollHeight;
}

// Helpers
function escapeHtml(text) {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function escapeRegex(string) {
    return string.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
}

// Live Server Plugin State & Logic
let isLiveServerInstalled = false;
let isLiveServerRunning = false;
let liveServerPort = null;
let liveServerUrl = '';

function initLiveServerPlugin() {
    isLiveServerInstalled = localStorage.getItem('novacode_live_server_installed') === 'true';
    const statusBtn = document.getElementById('status-live-btn');
    const installBtn = document.getElementById('btn-live-server-install');
    const uninstallBtn = document.getElementById('btn-live-server-uninstall');
    
    if (isLiveServerInstalled) {
        statusBtn.classList.remove('hidden');
        installBtn.classList.add('hidden');
        uninstallBtn.classList.remove('hidden');
    } else {
        statusBtn.classList.add('hidden');
        installBtn.classList.remove('hidden');
        uninstallBtn.classList.add('hidden');
    }
}

document.getElementById('btn-live-server-install').addEventListener('click', async () => {
    const progress = document.getElementById('live-server-progress');
    const fill = document.getElementById('live-server-progress-fill');
    progress.classList.remove('hidden');
    
    for (let i = 0; i <= 100; i += 25) {
        fill.style.width = i + '%';
        await new Promise(r => setTimeout(r, 300));
    }
    
    progress.classList.add('hidden');
    document.getElementById('btn-live-server-install').classList.add('hidden');
    document.getElementById('btn-live-server-uninstall').classList.remove('hidden');
    
    localStorage.setItem('novacode_live_server_installed', 'true');
    isLiveServerInstalled = true;
    
    document.getElementById('status-live-btn').classList.remove('hidden');
    toasts.success("Marketplace", "Live Server plugin installed!");
});

document.getElementById('btn-live-server-uninstall').addEventListener('click', async () => {
    if (isLiveServerRunning) {
        await stopLiveServer();
    }
    
    document.getElementById('btn-live-server-install').classList.remove('hidden');
    document.getElementById('btn-live-server-uninstall').classList.add('hidden');
    
    localStorage.removeItem('novacode_live_server_installed');
    isLiveServerInstalled = false;
    
    document.getElementById('status-live-btn').classList.add('hidden');
    toasts.warn("Marketplace", "Live Server plugin uninstalled.");
});

async function startLiveServer() {
    if (!openedFolder) {
        toasts.error("Live Server", "Please open a workspace directory first.");
        return;
    }
    
    showStatusMessage("Starting Live Server...");
    const portEl = document.getElementById('setting-live-port');
    const customPort = portEl ? parseInt(portEl.value) : 5500;
    
    const res = await api.startLiveServer(openedFolder.path, customPort);
    if (res && res.status === 'success') {
        isLiveServerRunning = true;
        liveServerPort = res.port;
        liveServerUrl = res.url;
        
        const btn = document.getElementById('status-live-btn');
        btn.classList.add('live-active');
        btn.querySelector('span').textContent = `Port: ${liveServerPort}`;
        
        toasts.success("Live Server", `Server started on port ${liveServerPort}`);
        showStatusMessage(`Live Server running at ${liveServerUrl}`);
        
        // Open built-in browser preview in Split Editor
        openLivePreviewInSplit(liveServerUrl);
    } else {
        toasts.error("Live Server Error", res ? res.error : "Failed to start server.");
    }
}

async function stopLiveServer() {
    showStatusMessage("Stopping Live Server...");
    const res = await api.stopLiveServer();
    if (res && res.status === 'stopped') {
        isLiveServerRunning = false;
        
        const btn = document.getElementById('status-live-btn');
        btn.classList.remove('live-active');
        btn.querySelector('span').textContent = 'Go Live';
        
        toasts.info("Live Server", "Server stopped.");
        showStatusMessage("Live Server stopped.");
        
        // Close split pane
        const grid = document.getElementById('editor-grid-container');
        if (grid.classList.contains('split-active')) {
            document.getElementById('btn-close-split').click();
        }
    }
}

function openLivePreviewInSplit(url) {
    document.getElementById('btn-split-right').click();
    
    const container = document.getElementById('monaco-editor-target-right');
    const filenameSpan = document.getElementById('right-pane-filename');
    filenameSpan.textContent = "Live Preview";
    
    // Inject active file relative path to address if available
    let initialUrl = url;
    if (activeFile && openedFolder && activeFile.endsWith('.html')) {
        const rel = activeFile.replace(openedFolder.path + '/', '');
        initialUrl = `${url}/${rel}`;
    }
    
    container.innerHTML = `
        <div class="live-preview-container">
            <div class="live-preview-nav">
                <div class="live-preview-address-bar" id="live-preview-url">${initialUrl}</div>
                <button class="pane-btn" id="btn-live-preview-refresh" title="Reload Page"><i data-lucide="refresh-cw"></i></button>
            </div>
            <iframe src="${initialUrl}" class="live-preview-iframe" id="live-preview-iframe"></iframe>
        </div>
    `;
    lucide.createIcons();
    
    document.getElementById('btn-live-preview-refresh').addEventListener('click', () => {
        const iframe = document.getElementById('live-preview-iframe');
        if (iframe) iframe.src = iframe.src;
    });
}

window.reloadLivePreview = function() {
    const iframe = document.getElementById('live-preview-iframe');
    if (iframe) {
        iframe.src = iframe.src;
        toasts.success("Live Server", "Page auto-reloaded.");
    }
};

document.getElementById('status-live-btn').addEventListener('click', () => {
    if (isLiveServerRunning) {
        stopLiveServer();
    } else {
        startLiveServer();
    }
});

// Click status bar language mode selector
const statusLangBtn = document.getElementById('status-editor-lang');
if (statusLangBtn) {
    statusLangBtn.style.cursor = 'pointer';
    statusLangBtn.addEventListener('click', () => {
        if (activeFile) {
            window.openLanguageSelector();
        } else {
            toasts.info("Language Selector", "Please open a file first to change its language mode.");
        }
    });
}

// App Settings Preferences Persistence
function saveAppPreferences() {
    const prefs = {
        fontSize: parseInt(document.getElementById('setting-font-size').value) || 14,
        wordWrap: document.getElementById('setting-word-wrap').checked,
        lineNumbers: document.getElementById('setting-line-numbers').checked,
        minimap: document.getElementById('setting-minimap').checked,
        autosave: document.getElementById('setting-autosave').checked,
        theme: currentTheme || 'nebula',
        toastTheme: (toasts && toasts.theme) ? toasts.theme : 'neon',
        livePort: parseInt(document.getElementById('setting-live-port')?.value) || 5500
    };
    localStorage.setItem('novacode_preferences', JSON.stringify(prefs));
}

function loadAppPreferences() {
    try {
        const prefsStr = localStorage.getItem('novacode_preferences');
        if (!prefsStr) return;
        const prefs = JSON.parse(prefsStr);
        
        if (prefs.fontSize !== undefined) {
            document.getElementById('setting-font-size').value = prefs.fontSize;
            document.getElementById('label-font-size').textContent = prefs.fontSize + 'px';
        }
        if (prefs.wordWrap !== undefined) {
            document.getElementById('setting-word-wrap').checked = prefs.wordWrap;
        }
        if (prefs.lineNumbers !== undefined) {
            document.getElementById('setting-line-numbers').checked = prefs.lineNumbers;
        }
        if (prefs.minimap !== undefined) {
            document.getElementById('setting-minimap').checked = prefs.minimap;
        }
        if (prefs.autosave !== undefined) {
            document.getElementById('setting-autosave').checked = prefs.autosave;
            setTimeout(() => {
                const event = new Event('change');
                document.getElementById('setting-autosave').dispatchEvent(event);
            }, 100);
        }
        if (prefs.theme !== undefined) {
            applyTheme(prefs.theme);
            syncThemeCardsActive(prefs.theme);
        }
        if (prefs.toastTheme !== undefined) {
            const toastSelect = document.getElementById('setting-toast-theme');
            if (toastSelect) {
                toastSelect.value = prefs.toastTheme;
                if (toasts) {
                    toasts.theme = prefs.toastTheme;
                }
            }
        }
        if (prefs.livePort !== undefined) {
            const portInput = document.getElementById('setting-live-port');
            if (portInput) {
                portInput.value = prefs.livePort;
            }
        }
    } catch (e) {
        console.error("Error loading preferences:", e);
    }
}

// Workspace State Persistence
function saveWorkspaceState() {
    if (openedFolder) {
        localStorage.setItem('novacode_active_workspace', openedFolder.path);
        localStorage.setItem('novacode_open_files', JSON.stringify(openFiles.map(f => f.filepath)));
        localStorage.setItem('novacode_active_file', activeFile || '');
    } else {
        localStorage.removeItem('novacode_active_workspace');
        localStorage.removeItem('novacode_open_files');
        localStorage.removeItem('novacode_active_file');
    }
}

async function loadWorkspaceState() {
    try {
        const savedWorkspace = localStorage.getItem('novacode_active_workspace');
        if (!savedWorkspace) return;
        
        showStatusMessage(`Restoring workspace: ${savedWorkspace}...`);
        const contents = await api.getDirContents(savedWorkspace);
        if (contents && !contents.error) {
            loadWorkspace({
                path: savedWorkspace,
                name: savedWorkspace.split('/').pop() || savedWorkspace,
                contents: contents
            });
            
            // Restore open files
            const savedFilesStr = localStorage.getItem('novacode_open_files');
            const savedActiveFile = localStorage.getItem('novacode_active_file');
            if (savedFilesStr) {
                const savedFiles = JSON.parse(savedFilesStr);
                for (const filepath of savedFiles) {
                    await openFile(filepath);
                }
                
                if (savedActiveFile && savedFiles.includes(savedActiveFile)) {
                    await openFile(savedActiveFile);
                }
            }
        }
    } catch (e) {
        console.error("Error loading workspace state:", e);
    }
}

// Rename & Subfolder file/folder operations
async function renamePath(oldPath, oldName) {
    showDialog("Rename Item", `Enter new name for "${oldName}":`, oldName, async (newName) => {
        if (!newName || newName === oldName) return;
        showStatusMessage(`Renaming ${oldName} to ${newName}...`);
        const res = await api.renamePath(oldPath, newName);
        if (res && res.success) {
            showStatusMessage("Item renamed successfully.");
            toasts.success("Renamed", `"${oldName}" has been renamed to "${newName}".`);
            
            // Update open files tab paths
            const fileIndex = openFiles.findIndex(f => f.filepath === oldPath);
            if (fileIndex !== -1) {
                openFiles[fileIndex].filepath = res.path;
                openFiles[fileIndex].name = newName;
                if (activeFile === oldPath) {
                    activeFile = res.path;
                }
                updateTabsUI();
            }
            
            await refreshWorkspace();
            saveWorkspaceState();
        } else {
            toasts.error("Rename Error", res ? res.error : "Unknown error");
        }
    });
}

function createNewFileInFolder(dirPath) {
    showDialog("Create New File", `Create file in ${dirPath.split('/').pop() || dirPath}:`, "", async (filename) => {
        if (!filename) return;
        showStatusMessage(`Creating file ${filename}...`);
        const res = await api.createFile(dirPath, filename);
        if (res && res.success) {
            showStatusMessage(`File ${filename} created.`);
            toasts.success("File Created", `"${filename}" has been created.`);
            await refreshWorkspace();
            openFile(res.path);
        } else {
            toasts.error("File Creation Error", res ? res.error : "Unknown error");
        }
    });
}

function createNewFolderInFolder(dirPath) {
    showDialog("Create New Directory", `Create directory in ${dirPath.split('/').pop() || dirPath}:`, "", async (dirname) => {
        if (!dirname) return;
        showStatusMessage(`Creating directory ${dirname}...`);
        const res = await api.createDirectory(dirPath, dirname);
        if (res && res.success) {
            showStatusMessage(`Directory ${dirname} created.`);
            toasts.success("Directory Created", `"${dirname}" has been created.`);
            await refreshWorkspace();
        } else {
            toasts.error("Directory Creation Error", res ? res.error : "Unknown error");
        }
    });
}

// Three-Button Close Dialog for Unsaved Changes
function showThreeButtonDialog(title, description, onConfirm, onExtra, onCancel) {
    document.getElementById('dialog-title-text').textContent = title;
    document.getElementById('dialog-body-desc').textContent = description;
    
    const inputEl = document.getElementById('dialog-text-input');
    inputEl.classList.add('hidden');
    
    const confirmBtn = document.getElementById('btn-dialog-confirm');
    const cancelBtn = document.getElementById('btn-dialog-cancel');
    const extraBtn = document.getElementById('btn-dialog-extra');
    
    confirmBtn.textContent = "Save";
    cancelBtn.textContent = "Cancel";
    
    extraBtn.textContent = "Don't Save";
    extraBtn.classList.remove('hidden');
    
    document.getElementById('dialog-overlay-wrapper').classList.remove('hidden');
    
    dialogCallback = (action) => {
        extraBtn.classList.add('hidden');
        confirmBtn.textContent = "Confirm";
        cancelBtn.textContent = "Cancel";
        
        if (action === 'confirm') {
            onConfirm();
        } else if (action === 'extra') {
            onExtra();
        } else {
            onCancel();
        }
    };
}

// Language Selector Status bar helper
function setLanguageMode(langId) {
    if (!monacoEditor) return;
    const model = monacoEditor.getModel();
    if (model) {
        monaco.editor.setModelLanguage(model, langId);
        document.getElementById('status-editor-lang').textContent = langId.toUpperCase();
        toasts.success("Language Mode", `Syntax highlighting changed to ${langId.toUpperCase()}`);
    }
}
