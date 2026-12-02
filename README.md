# zunami-tribe
## Запуск (Python 3.10+)
```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn backend.main:app --reload
```
Открыть http://localhost:8000 · документация API: http://localhost:8000/docs