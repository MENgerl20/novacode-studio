import os
import sys
import shutil
import subprocess
import webview
import shlex
import threading
import time
import re
import base64

class ThreadedHTTPServer(threading.Thread):
    def __init__(self, port, directory):
        super().__init__()
        self.port = port
        self.directory = directory
        self.daemon = True
        self.server = None
        
    def run(self):
        import http.server
        import socketserver
        
        class CustomHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):
            def end_headers(self):
                self.send_header('Access-Control-Allow-Origin', '*')
                self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
                self.send_header('Pragma', 'no-cache')
                self.send_header('Expires', '0')
                super().end_headers()
                
        handler = lambda *args, **kwargs: CustomHTTPRequestHandler(*args, directory=self.directory, **kwargs)
        socketserver.TCPServer.allow_reuse_address = True
        try:
            with socketserver.TCPServer(("", self.port), handler) as httpd:
                self.server = httpd
                httpd.serve_forever()
        except Exception as e:
            print(f"HTTP Server failed on port {self.port}: {e}")
            
    def stop(self):
        if self.server:
            self.server.shutdown()
            self.server.server_close()

class API:
    def __init__(self):
        self._window = None
        self.knowledge = ""
        self.is_trained = False
        self.live_server = None
        self.live_server_port = 5500
        self.live_server_folder = None
        self.watcher_thread = None
        self.watcher_active = False

    def set_window(self, window):
        self._window = window

    def minimize(self):
        self._window.minimize()

    def toggle_maximize(self):
        if self._window.maximized:
            self._window.restore()
        else:
            self._window.maximize()

    def destroy(self):
        self._window.destroy()

    def train_ai(self):
        def _train():
            time.sleep(180) # 3 minutes training simulation
            try:
                with open("knowledge_base.txt", "r", encoding="utf-8") as f:
                    self.knowledge = f.read()
                self.is_trained = True
                if self._window:
                    self._window.evaluate_js("showStatusMessage('AI Training Complete: Deep Python knowledge loaded.')")
            except Exception as e:
                print(f"Training failed: {e}")

        threading.Thread(target=_train, daemon=True).start()
        return {"status": "Training started (takes ~3 mins)..."}

    def suggest_fix(self, code):
        if not self.is_trained:
            return {"suggestion": None, "message": "AI is still learning. Please wait ~3 minutes."}
        
        # 1. Missing closing parenthesis at end of file
        if code.strip().endswith('('):
            return {"suggestion": code.strip() + ")", "message": "AI Fixed: Added missing closing parenthesis."}
        
        # 2. Missing colons after def/if/while/for
        pattern_colon = r"(def|if|while|for|elif|else)(.*)(?<!:)$"
        if re.search(pattern_colon, code, re.MULTILINE):
            fixed_code = re.sub(pattern_colon, r'\1\2:', code, flags=re.MULTILINE)
            return {"suggestion": fixed_code, "message": "AI Fixed: Added missing colon."}
            
        # 3. Print quotes
        pattern_print = r"print\((?![ \"'])(.+?)(?<![ \"'])\)"
        if re.search(pattern_print, code):
            fixed_code = re.sub(pattern_print, r'print("\1")', code)
            return {"suggestion": fixed_code, "message": "AI Fixed: Added missing quotes in print()."}
        
        return {"suggestion": None}

    def select_folder(self):
        if not self._window: return {"error": "Window not initialized"}
        result = self._window.create_file_dialog(webview.FOLDER_DIALOG)
        if result and len(result) > 0:
            folder_path = result[0]
            return {"path": folder_path.replace('\\', '/'), "name": os.path.basename(folder_path) or folder_path, "contents": self.get_dir_contents(folder_path)}
        return None

    def get_dir_contents(self, dir_path):
        try:
            if not os.path.exists(dir_path): return {"error": "Path does not exist"}
            items = []
            for entry in os.scandir(dir_path):
                items.append({"name": entry.name, "path": entry.path.replace('\\', '/'), "is_directory": entry.is_dir(), "size": entry.stat().st_size if entry.is_file() else 0})
            items.sort(key=lambda x: (not x["is_directory"], x["name"].lower()))
            return items
        except Exception as e: return {"error": str(e)}

    def read_file(self, filepath):
        try:
            if not os.path.exists(filepath): return {"error": f"File does not exist: {filepath}"}
            if os.path.isdir(filepath): return {"error": "Path is a directory, not a file"}
            with open(filepath, 'r', encoding='utf-8', errors='replace') as f: content = f.read()
            return {"content": content, "filepath": filepath.replace('\\', '/'), "name": os.path.basename(filepath)}
        except Exception as e: return {"error": str(e)}

    def read_file_base64(self, filepath):
        try:
            if not os.path.exists(filepath): return {"error": f"File does not exist: {filepath}"}
            if os.path.isdir(filepath): return {"error": "Path is a directory, not a file"}
            with open(filepath, 'rb') as f:
                content = f.read()
            encoded = base64.b64encode(content).decode('utf-8')
            return {"content": encoded, "filepath": filepath.replace('\\', '/'), "name": os.path.basename(filepath)}
        except Exception as e: return {"error": str(e)}

    def write_file(self, filepath, content):
        try:
            parent_dir = os.path.dirname(filepath)
            if parent_dir: os.makedirs(parent_dir, exist_ok=True)
            with open(filepath, 'w', encoding='utf-8') as f: f.write(content)
            return {"success": True}
        except Exception as e: return {"error": str(e)}

    def create_file(self, dir_path, name):
        try:
            filepath = os.path.join(dir_path, name)
            with open(filepath, 'w', encoding='utf-8') as f: pass
            return {"success": True, "path": filepath.replace('\\', '/'), "name": name}
        except Exception as e: return {"error": str(e)}

    def create_directory(self, dir_path, name):
        try:
            dirpath = os.path.join(dir_path, name)
            os.makedirs(dirpath, exist_ok=True)
            return {"success": True, "path": dirpath.replace('\\', '/'), "name": name}
        except Exception as e: return {"error": str(e)}

    def delete_path(self, path):
        try:
            if not os.path.exists(path): return {"error": "Path does not exist"}
            if os.path.isdir(path): shutil.rmtree(path)
            else: os.remove(path)
            return {"success": True}
        except Exception as e: return {"error": str(e)}

    def rename_path(self, old_path, new_name):
        try:
            if not os.path.exists(old_path): return {"error": "Path does not exist"}
            parent_dir = os.path.dirname(old_path)
            new_path = os.path.join(parent_dir, new_name)
            os.rename(old_path, new_path)
            return {"success": True, "path": new_path.replace('\\', '/')}
        except Exception as e: return {"error": str(e)}

    def execute_command(self, command, cwd=None):
        try:
            if not cwd or not os.path.exists(cwd): cwd = os.path.expanduser('~')
            cmd_parts = shlex.split(command)
            if not cmd_parts: return {"error": "Empty command"}
            process = subprocess.run(cmd_parts, cwd=cwd, shell=False, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=20)
            return {"stdout": process.stdout, "stderr": process.stderr, "returncode": process.returncode}
        except subprocess.TimeoutExpired: return {"error": "Command timed out after 20 seconds"}
        except Exception as e: return {"error": str(e)}
            
    def _is_binary_file(self, filepath):
        try:
            with open(filepath, 'tr') as check_file:
                check_file.read(512)
                return False
        except: return True

    def search_in_folder(self, dir_path, query, case_sensitive=False, whole_word=False):
        try:
            results = []
            if not os.path.exists(dir_path): return {"error": "Path does not exist"}
            for root, dirs, files in os.walk(dir_path):
                if '.git' in dirs: dirs.remove('.git')
                if 'node_modules' in dirs: dirs.remove('node_modules')
                if '__pycache__' in dirs: dirs.remove('__pycache__')
                for file in files:
                    filepath = os.path.join(root, file)
                    if self._is_binary_file(filepath): continue
                    try:
                        with open(filepath, 'r', encoding='utf-8', errors='ignore') as f:
                            for line_num, line in enumerate(f, 1):
                                match = False
                                if case_sensitive:
                                    if whole_word:
                                        match = re.search(r'\b' + re.escape(query) + r'\b', line) is not None
                                    else: match = query in line
                                else:
                                    if whole_word:
                                        match = re.search(r'\b' + re.escape(query) + r'\b', line, re.IGNORECASE) is not None
                                    else: match = query.lower() in line.lower()
                                if match:
                                    results.append({"filepath": filepath.replace('\\', '/'), "filename": file, "line_number": line_num, "line_content": line.strip()})
                                    if len(results) >= 100: return {"results": results, "capped": True}
                    except Exception: pass
            return {"results": results, "capped": False}
        except Exception as e: return {"error": str(e)}

    def start_live_server(self, folder_path, port=None):
        import socket
        if self.live_server:
            return {"status": "running", "port": self.live_server_port, "url": f"http://127.0.0.1:{self.live_server_port}"}
            
        start_port = 5500
        if port is not None:
            try:
                start_port = int(port)
            except (ValueError, TypeError):
                pass
                
        port = start_port
        attempts = 0
        max_attempts = 100
        while attempts < max_attempts:
            s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            try:
                s.bind(("", port))
                s.close()
                break
            except OSError:
                port += 1
                attempts += 1
        else:
            port = 5500
            while port < 5600:
                s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                try:
                    s.bind(("", port))
                    s.close()
                    break
                except OSError:
                    port += 1
                 
        self.live_server_port = port
        self.live_server_folder = folder_path
        
        try:
            self.live_server = ThreadedHTTPServer(self.live_server_port, self.live_server_folder)
            self.live_server.start()
            
            # Start file watcher
            self.watcher_active = True
            self.watcher_thread = threading.Thread(target=self._file_watcher, args=(self.live_server_folder,), daemon=True)
            self.watcher_thread.start()
            
            return {"status": "success", "port": self.live_server_port, "url": f"http://127.0.0.1:{self.live_server_port}"}
        except Exception as e:
            return {"error": str(e)}
            
    def stop_live_server(self):
        if not self.live_server:
            return {"status": "not_running"}
            
        try:
            self.watcher_active = False
            self.live_server.stop()
            self.live_server = None
            self.live_server_folder = None
            return {"status": "stopped"}
        except Exception as e:
            return {"error": str(e)}

    def _file_watcher(self, folder_path):
        import os
        import time
        
        last_mtimes = {}
        # Initial scan
        for root, dirs, files in os.walk(folder_path):
            if '.git' in dirs: dirs.remove('.git')
            if 'node_modules' in dirs: dirs.remove('node_modules')
            if '__pycache__' in dirs: dirs.remove('__pycache__')
            for file in files:
                filepath = os.path.join(root, file)
                try:
                    last_mtimes[filepath] = os.path.getmtime(filepath)
                except OSError:
                    pass
                    
        while self.watcher_active:
            time.sleep(0.5) # check every 500ms
            changed = False
            current_files = set()
            
            for root, dirs, files in os.walk(folder_path):
                if '.git' in dirs: dirs.remove('.git')
                if 'node_modules' in dirs: dirs.remove('node_modules')
                if '__pycache__' in dirs: dirs.remove('__pycache__')
                for file in files:
                    filepath = os.path.join(root, file)
                    current_files.add(filepath)
                    try:
                        mtime = os.path.getmtime(filepath)
                        if filepath not in last_mtimes or mtime > last_mtimes[filepath]:
                            last_mtimes[filepath] = mtime
                            if file.endswith(('.html', '.css', '.js', '.png', '.jpg', '.jpeg', '.svg')):
                                changed = True
                    except OSError:
                        pass
                        
            # Detect deleted files
            deleted_files = set(last_mtimes.keys()) - current_files
            if deleted_files:
                changed = True
                for f in deleted_files:
                    del last_mtimes[f]
                    
            if changed and self._window:
                # Trigger live reload in frontend!
                self._window.evaluate_js("reloadLivePreview()")

def main():
    api = API()
    current_dir = os.path.dirname(os.path.abspath(__file__))
    html_path = os.path.join(current_dir, 'frontend', 'index.html')
    window = webview.create_window(
        title='NovaCode Studio',
        url=html_path,
        js_api=api,
        width=1280,
        height=800,
        min_size=(800, 600),
        background_color='#0b0813',
        frameless=True
    )
    api.set_window(window)
    webview.start(debug=True)

if __name__ == '__main__':
    main()
