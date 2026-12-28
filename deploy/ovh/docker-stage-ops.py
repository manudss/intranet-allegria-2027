#!/usr/bin/env python3
"""Fixed Docker argv primitives for a dedicated OVH preprod slot.

Not a standalone tool, not wired to the SSH receiver. Calls must already be
inside the source/capacity checks, trusted env policy, shared locks and journal.
"""
import json
from pathlib import Path
import re
import subprocess


DOCKER=('/usr/bin/docker','--host','unix:///var/run/docker.sock')
PIN=re.compile(r'ghcr\.io/manudss/intranet-allegria-2027-preproduction@sha256:[a-f0-9]{64}\Z')
BASE_ENV={'PATH':'/usr/bin:/bin','LANG':'C','HOME':'/root'}
ROLE_STATE={'runtime','before-migration','after-migration','seed-status'}
PROJECT=re.compile(r'alegria-preproduction-next-[0-9a-f]{10}\Z')
SHA=re.compile(r'[0-9a-f]{40}\Z')
DIGEST=re.compile(r'sha256:[0-9a-f]{64}\Z')
MAILMAN_NETWORK='alegria-target-mailman_mailman'


class EngineError(RuntimeError):
    pass


def need(ok, why):
    if not ok:
        raise EngineError(why)


def command(action, argv, timeout, env=BASE_ENV):
    try:
        result=subprocess.run(argv,env=env,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE,timeout=timeout,check=True)
    except (subprocess.SubprocessError,OSError):
        # Runtime and provider diagnostics can carry private configuration.
        raise EngineError(action+' did not complete; check deployment state before retry') from None
    need(len(result.stdout)<=512_000,action+' response too large')
    try:
        return result.stdout.decode('utf8')
    except UnicodeError:
        raise EngineError(action+' response was not UTF-8') from None


def path_ok(value):
    need(isinstance(value,Path) and value.is_absolute() and ',' not in str(value)
         and not any(c.isspace() or ord(c)<32 for c in str(value)), 'invalid trusted host path')
    return str(value)


class Engine:
    def __init__(self, reviewed_root:Path, call=command):
        # All files under this root must already be validated by the host adapter.
        self.root=reviewed_root
        self.call=call

    def invoke(self,label,args,timeout=90,env=BASE_ENV):
        return self.call(label,(*DOCKER,*args),timeout,env)

    def pull(self,ref):
        need(isinstance(ref,str) and PIN.fullmatch(ref),'invalid pinned image')
        self.invoke('immutable image pull',('pull','--platform','linux/amd64',ref),900)

    def assert_image(self,image,source):
        ref=image['ref']
        need(PIN.fullmatch(ref) and ref.endswith('@'+image['manifest_digest']), 'wrong image reference')
        fmt='{{.Id}} {{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}} {{json .RepoDigests}}'
        first,arch,revision,repo_digests=self.invoke('pinned image inspection',('image','inspect','--format',fmt,ref),15).strip().split(' ',3)
        # The current containerd image store exposes a local descriptor digest,
        # while older Docker stores expose the config digest. In either case
        # RepoDigests must contain the exact requested leaf; the standalone
        # registry verifier independently proved the leaf/config relationship.
        need(ref in json.loads(repo_digests) and first in (image['manifest_digest'],image['config_digest'])
             and arch=='linux/amd64' and revision==source,'local pinned image did not match review')

    def _isolated_job(self,ref,env_file,argv,probe=False,extra=()):
        need(PIN.fullmatch(ref),'invalid pinned migration job image')
        path=path_ok(self.root/env_file)
        flags=['run','--rm','--pull','never','--user','node','--cap-drop','ALL','--security-opt','no-new-privileges',
               '--read-only','--tmpfs','/tmp:rw,noexec,nosuid,nodev,size=64m','--workdir','/app','--memory','1g',
               '--memory-swap','1g','--cpus','1','--pids-limit','96','--log-driver','none','--env-file',path,'--entrypoint','node']
        if probe:
            p=path_ok(self.root/'check-database-readonly.cjs')
            flags+=['--mount',f'type=bind,src={p},dst=/app/check-database-readonly.cjs,readonly']
        return self.invoke('read-only DB probe' if probe else 'first migration',(*flags,*extra,ref,*argv),45 if probe else 480)

    def database_probe(self,mode,ref,expected_ledger=None):
        need(mode in ROLE_STATE and ((mode in ('after-migration','seed-status') and isinstance(expected_ledger,str)
             and re.fullmatch(r'[a-f0-9]{64}',expected_ledger)) or (mode not in ('after-migration','seed-status') and expected_ledger is None)), 'unexpected DB probe')
        env='runtime.env' if mode=='runtime' else 'migration.env'
        argv=['/app/check-database-readonly.cjs',mode]
        if expected_ledger is not None: argv.append(expected_ledger)
        return json.loads(self._isolated_job(ref,env,argv,probe=True))

    def provenance_flags(self,project,release,suffix):
        source=release['source_sha']
        runtime=release['images']['runtime']
        migration=release['images']['migration']
        need(PROJECT.fullmatch(project) and SHA.fullmatch(source) and runtime!=migration, 'invalid reviewed preproduction job')
        for image in (runtime,migration):
            need(PIN.fullmatch(image['ref']) and DIGEST.fullmatch(image['manifest_digest'])
                 and image['ref'].endswith('@'+image['manifest_digest']), 'invalid reviewed image binding')
        return ('--name',project+'-'+suffix,'-e','OVH_AUTH_SOURCE_COMMIT='+source,
                '-e','OVH_AUTH_BUILD_MANIFEST='+migration['manifest_digest'],'-e','OVH_AUTH_RUNTIME_MANIFEST='+runtime['manifest_digest'])

    def apply_first_migration(self,project,release):
        # A timed-out CLI may have left its named container running. Inspect,
        # never repeat or automatically kill after the durable intent exists.
        extra=self.provenance_flags(project,release,'bootstrap-db')
        ref=release['images']['migration']['ref']
        return json.loads(self._isolated_job(ref,'migration.env',('/app/scripts/migrate-ovh-auth-durable.cjs',),extra=extra))

    def persistent_step(self,project,release,mode,authority):
        need(mode in ('initial-seed','additive'),'unreviewed persistent operation')
        extra=self.provenance_flags(project,release,mode)
        if mode=='initial-seed':
            ledger,plan=(authority[k] for k in ('ledger','seed_plan_digest'))
            need(re.fullmatch(r'[a-f0-9]{64}',ledger) and DIGEST.fullmatch(plan), 'invalid reviewed initial seed plan')
            extra+=('-e','OVH_AUTH_INITIAL_LEDGER_SHA256='+ledger,'-e','OVH_AUTH_INITIAL_PLAN_DIGEST='+plan)
        else:
            plan_text=json.dumps(authority['additive_plan'],sort_keys=True,separators=(',',':'))
            need(len(plan_text)<=16_384,'reviewed additive plan too large')
            extra+=('-e','OVH_AUTH_REVIEWED_ADDITIVE_PLAN='+plan_text)
        ref=release['images']['migration']['ref']
        return json.loads(self._isolated_job(ref,'migration.env',('/app/scripts/ovh-persistent-step.cjs',mode),extra=extra))

    def start_candidate_only(self,project,port,ref,origin):
        need(PROJECT.fullmatch(project) and type(port) is int
             and 1024<=port<=65535 and PIN.fullmatch(ref) and re.fullmatch(r'https://[a-z0-9][a-z0-9.-]+',origin),
             'invalid dedicated project/port/image/origin')
        env={**BASE_ENV,'ALEGRIA_RUNTIME_IMAGE':ref,'ALEGRIA_SLOT_PORT':str(port),
             'ALEGRIA_RUNTIME_ENV_FILE':path_ok(self.root/'runtime.env'),'ALEGRIA_CANDIDATE_ORIGIN':origin}
        flags=('compose','--project-name',project,'--project-directory',path_ok(self.root),'--env-file','/dev/null',
               '-f',path_ok(self.root/'compose.preproduction.yml'))
        self.invoke('isolated Compose config',(*flags,'config','--quiet'),15,env)
        self.invoke('isolated Compose start',(*flags,'up','-d','--wait','--wait-timeout','120','--no-build','--pull','never','api'),150,env)
        self.attach_mailman(project)

    def attach_mailman(self,project):
        # Compose ne declare pas le reseau du noyau Mailman, et un conteneur recree perd
        # tout rattachement fait a la main : le lien est donc refait a chaque demarrage,
        # et seulement quand le reseau existe, pour ne pas bloquer une preprod sans Mailman.
        need(PROJECT.fullmatch(project),'invalid dedicated project')
        listed=self.call('read the Mailman network',(*DOCKER,'network','ls','--filter','name=^'+MAILMAN_NETWORK+'$','--format','{{.Name}}'),15,BASE_ENV).strip()
        if listed!=MAILMAN_NETWORK:
            return False
        members=self.call('read the Mailman network members',(*DOCKER,'network','inspect','--format','{{json .Containers}}',MAILMAN_NETWORK),15,BASE_ENV)
        names={entry.get('Name') for entry in json.loads(members).values()}
        if f'{project}-api-1' in names:
            return True
        self.call('attach the candidate to the Mailman network',(*DOCKER,'network','connect',MAILMAN_NETWORK,f'{project}-api-1'),30,BASE_ENV)
        return True
