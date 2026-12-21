"""Memory measurements and platform cleanup from the user-supplied QuickFree.
See NOTICE.md for source provenance. No cleanup runs at import time.
"""
import ctypes
import gc
import os
import sys
import torch
import comfy.model_management as mm


def get_vram_usage_mb() -> float:
    """获取当前进程占用的显存（MB）"""
    if torch.cuda.is_available():
        total = 0
        for i in range(torch.cuda.device_count()):
            total += torch.cuda.memory_reserved(i)
        return total / (1024 * 1024)
    if hasattr(torch, "mps") and torch.backends.mps.is_available():
        try:
            return torch.mps.current_allocated_memory() / (1024 * 1024)
        except Exception:
            return 0.0
    return 0.0


def get_vram_stats() -> dict:
    """获取显存占用统计与压力比例（0.0 ~ 1.0），用于按钮动态变色"""
    if torch.cuda.is_available():
        total_mb = 0.0
        used_mb = 0.0
        reserved_mb = 0.0
        max_ratio = 0.0
        for i in range(torch.cuda.device_count()):
            try:
                free_b, total_b = torch.cuda.mem_get_info(i)
                reserved_b = torch.cuda.memory_reserved(i)
                used_b = max(0, total_b - free_b)
                # 以“当前空闲 + 本进程已预留”作为 ComfyUI 可用显存上限：
                # 释放显存后 reserved -> 0 时比例归零回到淡绿色；逼近爆显存时 free -> 0 比例趋近 1 变红
                budget_b = max(1, free_b + reserved_b)
                ratio = min(1.0, max(0.0, reserved_b / budget_b))
                max_ratio = max(max_ratio, ratio)
                total_mb += total_b / (1024 * 1024)
                used_mb += used_b / (1024 * 1024)
                reserved_mb += reserved_b / (1024 * 1024)
            except Exception:
                pass
        return {
            "supported": True,
            "reserved_mb": round(reserved_mb, 1),
            "used_mb": round(used_mb, 1),
            "total_mb": round(total_mb, 1),
            "ratio": round(max_ratio, 4),
        }
    if hasattr(torch, "mps") and torch.backends.mps.is_available():
        try:
            allocated_b = torch.mps.current_allocated_memory()
            total_b = mm.get_total_memory(torch.device("mps"))
            ratio = min(1.0, max(0.0, allocated_b / max(1, total_b)))
            allocated_mb = allocated_b / (1024 * 1024)
            return {
                "supported": True,
                "reserved_mb": round(allocated_mb, 1),
                "used_mb": round(allocated_mb, 1),
                "total_mb": round(total_b / (1024 * 1024), 1),
                "ratio": round(ratio, 4),
            }
        except Exception:
            pass
    return {
        "supported": False,
        "reserved_mb": 0.0,
        "used_mb": 0.0,
        "total_mb": 0.0,
        "ratio": 0.0,
    }


def get_ram_usage_mb() -> float:
    """获取当前进程占用的物理内存 RSS（MB），无需额外依赖"""
    try:
        import psutil
        return psutil.Process(os.getpid()).memory_info().rss / (1024 * 1024)
    except Exception:
        pass

    if sys.platform == "win32":
        try:
            class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
                _fields_ = [
                    ("cb", ctypes.c_ulong),
                    ("PageFaultCount", ctypes.c_ulong),
                    ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t),
                ]

            pmc = PROCESS_MEMORY_COUNTERS()
            pmc.cb = ctypes.sizeof(pmc)
            kernel32 = ctypes.windll.kernel32
            psapi = ctypes.windll.psapi
            kernel32.GetCurrentProcess.restype = ctypes.c_void_p
            psapi.GetProcessMemoryInfo.argtypes = [
                ctypes.c_void_p,
                ctypes.POINTER(PROCESS_MEMORY_COUNTERS),
                ctypes.c_ulong,
            ]
            psapi.GetProcessMemoryInfo.restype = ctypes.c_bool
            if psapi.GetProcessMemoryInfo(kernel32.GetCurrentProcess(), ctypes.byref(pmc), pmc.cb):
                return pmc.WorkingSetSize / (1024 * 1024)
        except Exception:
            pass
    elif sys.platform.startswith("linux"):
        try:
            with open("/proc/self/status", "r", encoding="utf-8") as f:
                for line in f:
                    if line.startswith("VmRSS:"):
                        return int(line.split()[1]) / 1024.0
        except Exception:
            pass
    return 0.0


def get_system_ram_bytes() -> tuple[int, int]:
    """获取系统总物理内存与当前可用内存（字节）"""
    try:
        import psutil
        vm = psutil.virtual_memory()
        return int(vm.total), int(vm.available)
    except Exception:
        pass

    try:
        cpu_dev = torch.device("cpu")
        total_b = int(mm.get_total_memory(cpu_dev))
        avail_b = int(mm.get_free_memory(cpu_dev))
        if total_b > 0:
            return total_b, max(0, avail_b)
    except Exception:
        pass

    if sys.platform == "win32":
        try:
            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(stat)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                return int(stat.ullTotalPhys), int(stat.ullAvailPhys)
        except Exception:
            pass
    return 0, 0


def get_ram_stats() -> dict:
    """获取内存占用统计与压力比例（0.0 ~ 1.0），用于按钮动态变色"""
    rss_mb = get_ram_usage_mb()
    total_b, avail_b = get_system_ram_bytes()
    if total_b > 0:
        rss_b = max(0.0, rss_mb * 1024 * 1024)
        used_b = max(0, total_b - avail_b)
        # 以“当前空闲内存 + ComfyUI 已占用内存”作为 ComfyUI 可用内存上限：
        # 释放内存后 rss 下降会回到淡绿色；逼近系统内存耗尽时 avail -> 0 比例趋近 1 变红
        budget_b = max(1.0, avail_b + rss_b)
        ratio = min(1.0, max(0.0, rss_b / budget_b))
        return {
            "supported": True,
            "process_mb": round(rss_mb, 1),
            "used_mb": round(used_b / (1024 * 1024), 1),
            "total_mb": round(total_b / (1024 * 1024), 1),
            "ratio": round(ratio, 4),
        }
    return {
        "supported": False,
        "process_mb": round(rss_mb, 1),
        "used_mb": 0.0,
        "total_mb": 0.0,
        "ratio": 0.0,
    }


def trim_os_memory():
    """调用系统底层 API 强制归还空闲物理内存"""
    if sys.platform == "win32":
        try:
            kernel32 = ctypes.windll.kernel32
            psapi = ctypes.windll.psapi
            kernel32.GetCurrentProcess.restype = ctypes.c_void_p
            handle = kernel32.GetCurrentProcess()

            kernel32.SetProcessWorkingSetSize.argtypes = [
                ctypes.c_void_p,
                ctypes.c_size_t,
                ctypes.c_size_t,
            ]
            kernel32.SetProcessWorkingSetSize.restype = ctypes.c_bool
            kernel32.SetProcessWorkingSetSize(
                handle, ctypes.c_size_t(-1), ctypes.c_size_t(-1)
            )

            psapi.EmptyWorkingSet.argtypes = [ctypes.c_void_p]
            psapi.EmptyWorkingSet.restype = ctypes.c_bool
            psapi.EmptyWorkingSet(handle)
        except Exception:
            pass
    elif sys.platform.startswith("linux"):
        try:
            libc = ctypes.CDLL("libc.so.6")
            libc.malloc_trim.argtypes = [ctypes.c_size_t]
            libc.malloc_trim.restype = ctypes.c_int
            libc.malloc_trim(0)
        except Exception:
            pass


def clear_gpu_cache():
    """深度清理 GPU 显存与 IPC 缓存"""
    try:
        mm.soft_empty_cache(force=True)
    except TypeError:
        mm.soft_empty_cache()

    if torch.cuda.is_available():
        for i in range(torch.cuda.device_count()):
            with torch.cuda.device(i):
                torch.cuda.synchronize()
                torch.cuda.empty_cache()
                torch.cuda.ipc_collect()
    elif hasattr(torch, "mps") and torch.backends.mps.is_available():
        torch.mps.empty_cache()


