import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'mailman'))
from probe import HOST, REST, local_request


def connection(status=200, payload=b'{}'):
    conn = MagicMock()
    response = conn.getresponse.return_value
    response.status = status
    response.headers = {'Location': '/member/fixture'}
    response.read.return_value = payload
    return conn


class TestProbeHttp(unittest.TestCase):
    def test_form_posts_to_fixed_loopback_and_closes(self):
        conn = connection(201)
        with patch('probe.HTTPConnection', return_value=conn) as factory:
            result = local_request('POST', 'members', {201}, 'fake', {'subscriber': 'only@fixture.example'})
        factory.assert_called_once_with(HOST, REST, timeout=5)
        conn.request.assert_called_once_with('POST', '/3.1/members', body=b'subscriber=only%40fixture.example',
             headers={'Authorization': 'Basic fake', 'Connection': 'close',
                      'Content-Type': 'application/x-www-form-urlencoded'})
        conn.close.assert_called_once()
        self.assertEqual(result[0], 201)

    def test_interrupted_get_retries_but_mutation_is_not_replayed(self):
        old, new = connection(), connection()
        old.getresponse.side_effect = ConnectionResetError
        with patch('probe.HTTPConnection', side_effect=[old, new]) as factory, patch('probe.time.sleep'):
            self.assertEqual(local_request('GET', 'fixture', {200}, 'fake')[0], 200)
        self.assertEqual(factory.call_count, 2)
        old.close.assert_called_once()
        with patch('probe.HTTPConnection', return_value=old) as factory:
            with self.assertRaises(ConnectionResetError):
                local_request('PATCH', 'fixture', {200}, 'fake', {})
        factory.assert_called_once()

    def test_refuse_redirect_or_large_payload(self):
        for conn in (connection(301), connection(payload=b'a' * 65537)):
            with patch('probe.HTTPConnection', return_value=conn) as factory, self.assertRaises(RuntimeError):
                local_request('GET', 'fixture', {200}, 'fake')
            factory.assert_called_once()
            conn.close.assert_called_once()
