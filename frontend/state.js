// State management
export const state = {
    openedFolder: null,
    openFiles: [],
    activeFile: null,
    terminalCwd: 'C:/',
    themes: ['nebula', 'cyberpunk', 'mint', 'sakura']
};

export function updateState(newState) {
    Object.assign(state, newState);
}
