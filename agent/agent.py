import psutil
from datetime import datetime


def collect_metrics():
    cpu = psutil.cpu_percent(interval=1)
    ram = psutil.virtual_memory()
    disk = psutil.disk_usage("C:\\")
    collected_at = datetime.now().astimezone().isoformat()

    return {
        "cpu_percent": cpu,
        "ram_percent": ram.percent,
        "disk_percent": disk.percent,
        "collected_at": collected_at
    }

print(collect_metrics())