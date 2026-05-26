// Complete API Layer abstraction for NovaCode Studio backend API
export const api = {
    // Window controls
    minimize: () => pywebview.api.minimize(),
    toggleMaximize: () => pywebview.api.toggle_maximize(),
    destroy: () => pywebview.api.destroy(),

    // File / Directory operations
    selectFolder: () => pywebview.api.select_folder(),
    getDirContents: (path) => pywebview.api.get_dir_contents(path),
    readFile: (path) => pywebview.api.read_file(path),
    readFileBase64: (path) => pywebview.api.read_file_base64(path),
    writeFile: (path, content) => pywebview.api.write_file(path, content),
    createFile: (dirPath, name) => pywebview.api.create_file(dirPath, name),
    createDirectory: (dirPath, name) => pywebview.api.create_directory(dirPath, name),
    deletePath: (path) => pywebview.api.delete_path(path),
    renamePath: (oldPath, newName) => pywebview.api.rename_path(oldPath, newName),

    // Search and Terminal
    executeCommand: (cmd, cwd) => pywebview.api.execute_command(cmd, cwd),
    searchInFolder: (path, q, cs, ww) => pywebview.api.search_in_folder(path, q, cs, ww),

    // AI Plugin features
    trainAi: () => pywebview.api.train_ai(),
    suggestFix: (code) => pywebview.api.suggest_fix(code),

    // Live Server features
    startLiveServer: (path, port) => pywebview.api.start_live_server(path, port),
    stopLiveServer: () => pywebview.api.stop_live_server()
};
