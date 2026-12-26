<?php

declare(strict_types=1);
require __DIR__ . '/Admission.php';

use Alegria\Nextcloud\Admission;

function check(bool $value, string $label): void {
    if (!$value) {
        throw new RuntimeException($label);
    }
}

$allowed = true;
$calls = 0;
$issuer = 'https://neon.fixture.test/fixture/auth';
$credential = str_repeat('a', 48);
$policy = new Admission('https://intranet.fixture.test', $issuer, $credential,
    function ($url, $headers, $body) use (&$allowed, &$calls, $issuer, $credential) {
        ++$calls;
        check($url === 'https://intranet.fixture.test/api/sso/team/entitlements/nextcloud', 'Unexpected destination');
        check($headers['Authorization'] === 'Bearer ' . $credential, 'Wrong credential');
        check(json_decode($body, true) === ['iss' => $issuer, 'sub' => 'team1'], 'Wrong principal');
        if ($allowed === 'offline') {
            throw new RuntimeException('Fixture unavailable');
        }
        return ['status' => 200, 'body' => json_encode(['allowed' => $allowed])];
    });
$claims = ['iss' => $issuer, 'sub' => 'team1'];
$bound = $claims + ['nativeUid' => 'existing-cloud-uid'];
check($policy->allowsClaims($claims), 'Denied verified principal');
check($policy->allowsBoundSession('existing-cloud-uid', $bound), 'Denied same account');
check(!$policy->allowsBoundSession('otro', $bound), 'Allowed mismatched native account');
check(!$policy->allowsClaims(['iss' => 'https://other.fixture.test', 'sub' => 'team1']), 'Allowed a wrong issuer');
check($calls === 2, 'Made a policy call for rejected local identity');
$allowed = false;
check(!$policy->allowsBoundSession('existing-cloud-uid', $bound), 'Ignored withdrawal');
$allowed = 'offline';
check(!$policy->allowsBoundSession('existing-cloud-uid', $bound), 'Failed open during outage');
echo "Nextcloud admission and native session binding fixture: OK\n";
