#!/usr/bin/env python3
"""OVH EU VPS inspection. Intentionally has no method to submit a rebuild."""
import argparse
import json
import os
import re
import ssl
import sys
from urllib.error import HTTPError
from urllib.parse import urlencode, quote
from urllib.request import Request, HTTPRedirectHandler, HTTPSHandler, ProxyHandler, build_opener

API = 'https://api.eu.ovhcloud.com/v1'
TOKEN_URL = 'https://www.ovh.com/auth/oauth2/token'
SERVICE = re.compile(r'vps-[a-zA-Z0-9-]{4,40}\.vps\.ovh\.net')
IMAGE_ID = re.compile(r'[a-zA-Z0-9._-]{1,128}')


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError('unexpected provider redirect')


def read_json(request):
    # No inherited proxy and no redirect carrying authorization to another origin.
    opener = build_opener(ProxyHandler({}), HTTPSHandler(context=ssl.create_default_context()), NoRedirect())
    with opener.open(request, timeout=15) as response:
        data = response.read(1_048_577)
        if len(data) > 1_048_576:
            raise ValueError('provider response too large')
    return json.loads(data)


def authorize(client, secret):
    if not client or not secret:
        raise ValueError('read-only OVH service-account credentials missing')
    request = Request(TOKEN_URL, data=urlencode({'grant_type': 'client_credentials', 'client_id': client,
                                               'client_secret': secret, 'scope': 'all'}).encode(), method='POST',
                      headers={'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded'})
    response = read_json(request)
    token = response.get('access_token')
    if str(response.get('token_type', '')).lower() != 'bearer':
        raise ValueError('expected OVH Bearer response')
    if not isinstance(token, str) or not re.fullmatch(r'[A-Za-z0-9._~+/=-]{8,16384}', token):
        raise ValueError('unexpected OVH token format')
    return token


def inspector(service, image, get):
    if not SERVICE.fullmatch(service) or (image and (not IMAGE_ID.fullmatch(image) or image in ('.', '..'))):
        raise ValueError('invalid approved service or image identifier')
    path = f'/vps/{service}'
    server = get(path)
    if server.get('name') != service:
        raise ValueError('wrong VPS readback')
    available = get(path + '/images/available')
    if (not isinstance(available, list) or not 1 <= len(available) <= 250 or
            not all(isinstance(i, str) and IMAGE_ID.fullmatch(i) and i not in ('.', '..') for i in available)):
        raise ValueError('unexpected image catalog')
    selected = None
    if image:
        if image not in available:
            raise ValueError('selected image absent from the exact service catalog')
        selected = get(path + '/images/available/' + quote(image, safe=''))
        if selected.get('id') != image or not isinstance(selected.get('name'), str):
            raise ValueError('selected image readback did not match its catalog entry')
        selected = {'id': selected['id'], 'name': selected['name']}
    return {'mode': 'read-only', 'service': service, 'zone': server.get('zone'), 'state': server.get('state'),
            'image_ids': available if selected is None else None, 'image': selected,
            'rebuild_submitted': False, 'new_host_identity_verified': False,
            'iam_rebuild_authority_verified': False}


def request_preview(image, public_client_key):
    """Return the shape of the documented API request, offline. No HTTP call."""
    if (not IMAGE_ID.fullmatch(image) or image in ('.', '..') or
            not re.fullmatch(r'ssh-ed25519 [A-Za-z0-9+/=]{68}', public_client_key)):
        raise ValueError('expected approved image and an Ed25519 public client key')
    return {'imageId': image, 'publicSshKey': public_client_key}


def task_disposition(task, expected_id):
    if type(expected_id) is not int or expected_id < 1 or type(task.get('id')) is not int or task.get('id') != expected_id:
        raise ValueError('wrong provider task')
    if task.get('type') != 'reinstallVm':
        raise ValueError('unexpected provider operation')
    state = task.get('state')
    if state == 'done':
        return 'provider-complete-host-unverified'
    if state in ('todo', 'doing', 'waitingAck'):
        return 'await'
    raise ValueError('unexpected or blocked task; no repeat rebuild')


def public_result(result):
    return {'mode': 'read-only', 'catalog_read': True, 'reviewed_image_confirmed': result['image'] is not None,
            'rebuild_submitted': False, 'new_host_identity_verified': False,
            'iam_rebuild_authority_verified': False}


def main():
    args = argparse.ArgumentParser()
    args.add_argument('--image', default='')
    args.add_argument('--public-summary', action='store_true')
    options = args.parse_args()
    try:
        service = os.environ.get('OVH_READONLY_SERVICE', '')
        if not SERVICE.fullmatch(service) or (options.image and (not IMAGE_ID.fullmatch(options.image) or options.image in ('.', '..'))):
            raise ValueError('exact approved service and a valid optional image ID are required')
        token = authorize(os.environ.get('OVH_READONLY_CLIENT_ID'), os.environ.get('OVH_READONLY_CLIENT_SECRET'))

        def get(path):
            return read_json(Request(API + path, method='GET', headers={'Accept': 'application/json',
                                                                         'Authorization': 'Bearer ' + token}))

        result = inspector(service, options.image, get)
        print(json.dumps(public_result(result) if options.public_summary else result, sort_keys=True))
    except HTTPError as error:
        sys.exit(f'OVH read-only inspection failed: HTTP {error.code}')
    except (KeyError, TypeError, ValueError, OSError, AttributeError):
        sys.exit('OVH read-only inspection refused or failed')


if __name__ == '__main__':
    main()
