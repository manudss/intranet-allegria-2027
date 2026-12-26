#!/usr/bin/env python3
"""Fixed root-local entry point for the attested fresh OVH preproduction topology."""
from importlib.machinery import SourceFileLoader
from pathlib import Path
import sys

sys.dont_write_bytecode=True
executor=SourceFileLoader('alegria_fresh_host_executor',str(Path(__file__).with_name('execute-preproduction.py'))).load_module()
try:
    executor.main(fresh_host=True)
except (executor.state.StateError,executor.host.NotReady,executor.engine.EngineError,executor.results.WrongReceipt,
        executor.bootstrap.StageError,ValueError,TypeError,KeyError,OSError) as error:
    raise SystemExit(f'Fresh-host preproduction stopped ({type(error).__name__}); reconcile protected receipts before retry.') from None
