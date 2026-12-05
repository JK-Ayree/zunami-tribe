import psutil


def collect_metrics():
    cpu = psutil.cpu_percent(interval=1)
    ram = psutil.virtual_memory()
    disk = psutil.disk_usage("C:\\")

    return {
        "cpu_percent": cpu,
        "ram_percent": ram.percent,
        "disk_percent": disk.percent
    }

print(collect_metrics())