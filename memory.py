"""Queue-coordinated QuickFree integration for Formless.

Model unloading and execution-cache reset are always requested through
ComfyUI's worker flags. The HTTP thread never unloads a running model.
"""
import asyncio
import gc
import logging
from contextlib import nullcontext
from aiohttp import web
from server import PromptServer
from . import memory_stats as stats

PREFIX='/formless/memory'

class MemoryService:
    def __init__(self,server,poll_interval=.05):
        self.server=server
        self.poll_interval=poll_interval
        self._lock=asyncio.Lock()
        self._task=None
        self._mode=None
        self._before=None
        self.last_result=None

    def _queue(self):
        queue=getattr(self.server,'prompt_queue',None)
        if queue is None:raise RuntimeError('任务队列尚未准备好，请稍后重试。')
        return queue

    @staticmethod
    def _running(queue):return bool(queue.get_current_queue()[0])

    @staticmethod
    def _flags_pending(queue):
        flags=queue.get_flags(reset=False)
        return bool(flags.get('unload_models') or flags.get('free_memory'))

    def snapshot(self):
        return {'status':'ok','vram':stats.get_vram_stats(),'ram':stats.get_ram_stats(),'cleanup':{'pending':self._mode is not None,'mode':self._mode,'last_status':(self.last_result or {}).get('status')}}

    def _idle_extra_cleanup(self,queue,mode):
        # The queue mutex prevents a new job from starting between the idle
        # check and cache/OS trimming. Existing running jobs are never touched.
        guard=getattr(queue,'mutex',None)
        with guard if guard is not None else nullcontext():
            if self._running(queue) or self._flags_pending(queue):return None
            for _ in range(3):gc.collect()
            stats.clear_gpu_cache()
            if mode=='ram':stats.trim_os_memory()
            return self.snapshot()

    async def _finish(self,queue):
        try:
            while True:
                while self._running(queue) or self._flags_pending(queue):
                    await asyncio.sleep(self.poll_interval)
                mode=self._mode
                data=await asyncio.to_thread(self._idle_extra_cleanup,queue,mode)
                if data is None:
                    await asyncio.sleep(self.poll_interval)
                    continue
                async with self._lock:
                    if mode!=self._mode or self._flags_pending(queue):continue
                    key='reserved_mb' if mode=='vram' else 'process_mb'
                    current=data['vram' if mode=='vram' else 'ram'][key]
                    data.update(mode=mode,freed_mb=round(max(0.,self._before[mode]-current),1),current_mb=round(current,1))
                    self._mode=None
                    data['cleanup']={'pending':False,'mode':None,'last_status':'ok'}
                    self.last_result=data
                    return data
        except asyncio.CancelledError:
            self._mode=None
            raise
        except Exception as exc:
            logging.exception('Formless memory cleanup failed')
            self._mode=None
            data={'status':'error','message':f'清理失败：{exc}'}
            self.last_result=data
            return data

    async def request(self,mode,wait_timeout=1.):
        if mode not in ('vram','ram'):raise ValueError('未知清理模式。')
        queue=self._queue()
        async with self._lock:
            if self._mode is None:
                self._before={'vram':stats.get_vram_usage_mb(),'ram':stats.get_ram_usage_mb()}
                self._mode=mode
                queue.set_flag('unload_models',True)
                if mode=='ram':queue.set_flag('free_memory',True)
                self._task=asyncio.create_task(self._finish(queue),name='Formless memory cleanup')
            elif mode=='ram' and self._mode!='ram':
                self._mode='ram'
                queue.set_flag('unload_models',True)
                queue.set_flag('free_memory',True)
            task=self._task
        if not self._running(queue) and wait_timeout>0:
            try:return await asyncio.wait_for(asyncio.shield(task),timeout=wait_timeout)
            except asyncio.TimeoutError:pass
        data=await asyncio.to_thread(self.snapshot)
        data.update(status='busy',mode=self._mode,message='已预约清理，任务完成且工作线程释放缓存后会自动处理。')
        return data

    async def close(self,*args):
        if self._task is not None and not self._task.done():
            self._task.cancel()
            try:await self._task
            except asyncio.CancelledError:pass

def register_routes(server=None):
    server=server or getattr(PromptServer,'instance',None)
    if server is None:return None
    existing=getattr(server,'_formless_memory_service',None)
    if existing is not None:return existing
    service=MemoryService(server)

    async def get_stats(request):return web.json_response(await asyncio.to_thread(service.snapshot))

    async def release(request):
        mode=request.match_info.get('mode','')
        if mode not in ('vram','ram'):return web.json_response({'status':'error','message':'未知清理模式。'},status=400)
        try:data=await service.request(mode)
        except RuntimeError as exc:return web.json_response({'status':'error','message':str(exc)},status=503)
        return web.json_response(data,status=500 if data['status']=='error' else 200)

    server.routes.get(PREFIX+'/stats')(get_stats)
    server.routes.post(PREFIX+'/{mode}')(release)
    server._formless_memory_service=service
    app=getattr(server,'app',None)
    if app is not None and not app.frozen:app.on_cleanup.append(service.close)
    return service
