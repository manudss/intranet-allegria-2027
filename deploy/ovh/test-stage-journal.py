#!/usr/bin/env python3
from importlib.machinery import SourceFileLoader
import os
from pathlib import Path
import tempfile

m=SourceFileLoader('alegria_journal',str(Path(__file__).with_name('stage-journal.py'))).load_module()
with tempfile.TemporaryDirectory() as root:
    fd=os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        key=('fictional','br-test','app_test')
        first=m.Journal(fd,key)
        assert first.state()=='new'
        first.mark('intent',{'run_id':1})
        restart=m.Journal(fd,key)
        assert restart.state()=='intent'
        try: restart.mark('intent',{'run_id':2})
        except m.JournalError: pass
        else: raise AssertionError('repeat with new release allowed')
        first.mark('committed',{'connection':'closed'})
        restart.mark('staged',{'loopback_health':True})
        assert first.state()=='staged'
        other=m.Journal(fd,('fictional','br-2','app_test'))
        assert other.state()=='new'
        bad=os.open(other.file('committed'),os.O_WRONLY|os.O_CREAT,0o600,dir_fd=fd); os.close(bad)
        try: other.state()
        except m.JournalError: pass
        else: raise AssertionError('orphaned commit treated as safe')
    finally:
        os.close(fd)
print('OK: device-backed durable journal, no repeat after reopen under a new run, isolated authorities, bad ordering refused.')
