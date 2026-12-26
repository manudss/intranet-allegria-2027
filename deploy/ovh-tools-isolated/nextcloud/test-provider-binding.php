<?php

declare(strict_types=1);
require __DIR__ . '/ProviderBinding.php';
use Alegria\Nextcloud\ProviderBinding;

function expect(bool $value, string $label): void {
    if (!$value) {
        throw new RuntimeException($label);
    }
}
$issuer = 'https://neon.fixture.test/db/auth';
$settings = [
    'provider' => 'alegria-fixture', 'issuer' => $issuer,
    'intranetOrigin' => 'https://intranet.fixture.test', 'credential' => str_repeat('a', 48),
    'protectedUids' => ['breakglass'], 'retiredUids' => ['retired-fixture'],
    'bindings' => [['sub' => 'provider-01', 'nativeUid' => 'existing-nextcloud-01']],
];
$allowed = true;
$calls = 0;
$check = function ($url, $headers, $body) use (&$allowed, &$calls, $issuer) {
    $calls++;
    expect($url === 'https://intranet.fixture.test/api/sso/team/entitlements/nextcloud', 'Wrong policy destination');
    expect(json_decode($body, true) === ['iss' => $issuer, 'sub' => 'provider-01'], 'Wrong outgoing claims');
    return ['status' => 200, 'body' => json_encode(['allowed' => $allowed])];
};
$binding = new ProviderBinding($settings, $check);
$claims = ['iss' => $issuer, 'sub' => 'provider-01', 'email' => 'irrelevant@fixture.test'];
expect($binding->targetUid('alegria-fixture', $claims) === 'existing-nextcloud-01', 'Did not retain existing UID');
expect($binding->targetUid('different-provider', $claims) === null, 'Wrong provider accepted');
expect($binding->targetUid('alegria-fixture', ['iss' => $issuer, 'sub' => 'other', 'email' => 'irrelevant@fixture.test']) === null, 'Relied on email');
expect($binding->targetUid('alegria-fixture', ['iss' => 'https://other.fixture.test', 'sub' => 'provider-01']) === null, 'Wrong issuer accepted');
expect($calls === 1, 'Invalid account caused policy request');
expect($binding->allowsMappedUid('retired-fixture') === false, 'Retired native UID was allowed');
expect($binding->allowsMappedUid('unrelated-native') === null, 'Unrelated native UID was put under Alegria policy');
expect($calls === 1, 'Retired or unrelated UID caused policy request');
expect($binding->allowsMappedUid('existing-nextcloud-01') === true, 'Mapped native UID was not admitted');
$allowed = false;
expect($binding->allowsMappedUid('existing-nextcloud-01') === false, 'Withdrew right but allowed native API');
expect($binding->targetUid('alegria-fixture', $claims) === null, 'Withdrew right but accepted login');
foreach (['BREAKGLASS', 'Existing-nextcloud-01'] as $uid) {
    $bad = $settings;
    $bad['bindings'][] = ['sub' => 'provider-02', 'nativeUid' => $uid];
    try {
        new ProviderBinding($bad, $check);
        throw new RuntimeException('Accepted protected or ambiguous UID');
    } catch (InvalidArgumentException) {}
}
echo "Nextcloud native UID mapping fixture: OK\n";
