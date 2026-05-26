@echo off
cd /d "%~dp0"
for /f "tokens=1,* delims==" %%a in ('findstr /v "^#" .env ^| findstr "="') do set "%%a=%%b"
.venv312\Scripts\python.exe -u -m uvicorn main:app --port 8000 --reload
