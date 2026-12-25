"""Compose plan for a disposable production-shaped API. Not a deployer.

The input is the reviewed VPS production Compose file, never a live environment.
Use only a locally built fixture image and an internal database in the same project.
"""
from copy import deepcopy
import re

PROJECT = 'alegria-production-fixture'
ACTUAL_PRODUCTION_BIND = '127.0.0.1:18086:3000'
FIXTURE_BIND = '127.0.0.1:19104:3000'
EXPECTED_ENV = {'NODE_ENV': 'production', 'PORT': '3000', 'ALEGRIA_PRODUCTION_STRICT_DB': 'true',
                'PREVIEW_DEPLOYMENT': 'false', 'FAMILY_HEALTH_DEMO_OPEN': '',
                'FAMILY_PREVIEW_DEMO_ENABLED': '', 'FAMILY_PREVIEW_MAIL_ENABLED': ''}


def render(source, api_image, database_image):
    if (set(source) != {'name','services'} or source['name'] != 'alegria-production' or
            set(source['services']) != {'api'}):
        raise ValueError('Unexpected production project contract')
    upstream = source['services']['api']
    if (upstream['image'] != '${PROD_RUNTIME_IMAGE:?digest required}' or
            upstream['ports'] != [ACTUAL_PRODUCTION_BIND] or
            upstream['environment'] != EXPECTED_ENV or
            upstream['env_file'] != [{'path': 'runtime.env','format': 'raw'}] or
            (upstream.get('security_opt'), upstream.get('cap_drop'), upstream.get('user')) !=
            (['no-new-privileges:true'], ['ALL'], 'node') or
            set(upstream) != {'image','restart','env_file','environment','ports','security_opt','cap_drop',
                              'user','mem_limit','healthcheck'}):
        raise ValueError('Review changed production contract before building a fixture')
    if not re.fullmatch(r'alegria-vps-candidate:[0-9a-f]{40}', api_image):
        raise ValueError('Only a local exact-revision fixture image is allowed')
    if not re.fullmatch(r'(?:docker\.io/library/)?postgres@sha256:[0-9a-f]{64}', database_image):
        raise ValueError('Only a pinned local PostgreSQL fixture image is allowed')
    api = deepcopy(upstream)
    del api['env_file']  # Never read runtime.env, migration.env, identity.env or GitHub secrets.
    api.update(image=api_image, pull_policy='never', ports=[FIXTURE_BIND], networks=['sandbox'],
               healthcheck={'test':['CMD','node','-e',
                  "fetch('http://127.0.0.1:3000/api').then(r=>r.json()).then(b=>process.exit(b.message==='Hello API'?0:1))"],
                  'interval':'5s','timeout':'3s','retries':15})
    # This is a constant fictitious endpoint containing no host/Neon identity; the
    # real TLS and separate role guards are left in the source and are not relaxed there.
    del api['environment']['ALEGRIA_PRODUCTION_STRICT_DB']
    api['environment'].update(DATABASE_URL='postgresql://fixture:fixture-only@db:5432/fixture',
                              DB_SSL='false', CORS_ORIGIN='https://prod.alegria.invalid',
                              FAMILY_MAIL_PROVIDER='disabled', PREPROD_DISABLE_EXTERNAL_MAP_SERVICES='true')
    db = {'image':database_image, 'pull_policy':'never', 'networks':['sandbox'],
          'environment':{'POSTGRES_DB':'fixture','POSTGRES_USER':'fixture','POSTGRES_PASSWORD':'fixture-only'},
          'volumes':['db-state:/var/lib/postgresql/data']}
    return {'name':PROJECT, 'services':{'api':api,'db':db},
            'volumes':{'db-state':{}}, 'networks':{'sandbox':{'internal':True}}}
