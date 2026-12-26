<?php

declare(strict_types=1);

namespace Alegria\Nextcloud;

/** Application-side contract. The caller must pass claims verified by installed user_oidc, never HTTP headers. */
final class Admission {
    private readonly \Closure $post;

    public function __construct(
        private readonly string $intranetOrigin,
        private readonly string $expectedIssuer,
        private readonly string $credential,
        callable $post,
    ) {
        if (!filter_var($intranetOrigin, FILTER_VALIDATE_URL)
            || !preg_match('/\Ahttps:\/\/[a-z0-9.-]+\z/i', $intranetOrigin)
            || !str_starts_with($expectedIssuer, 'https://')
            || !preg_match('/\A[A-Za-z0-9_-]{32,160}\z/', $credential)) {
            throw new \InvalidArgumentException('Invalid Nextcloud entitlement configuration');
        }
        $this->post = \Closure::fromCallable($post);
    }

    public function allowsClaims(array $verified): bool {
        $sub = $verified['sub'] ?? null;
        if (($verified['iss'] ?? null) !== $this->expectedIssuer || !is_string($sub)
            || !preg_match('/\A[^\s\p{Cc}]{1,128}\z/u', $sub)) {
            return false;
        }
        try {
            $reply = ($this->post)($this->intranetOrigin . '/api/sso/team/entitlements/nextcloud', [
                'Authorization' => 'Bearer ' . $this->credential,
                'Content-Type' => 'application/json',
                'Accept' => 'application/json',
            ], json_encode(['iss' => $verified['iss'], 'sub' => $sub], JSON_THROW_ON_ERROR));
            if (!is_array($reply) || ($reply['status'] ?? null) !== 200 || !is_string($reply['body'] ?? null) || strlen($reply['body']) > 512) {
                return false;
            }
            return json_decode($reply['body'], true, 4, JSON_THROW_ON_ERROR) === ['allowed' => true];
        } catch (\Throwable) {
            return false;
        }
    }

    /** Call with server-side session identity only. The adapter does not create or look up local accounts. */
    public function allowsBoundSession(string $nativeUid, array $serverSession): bool {
        return $nativeUid !== '' && ($serverSession['nativeUid'] ?? null) === $nativeUid
            && $this->allowsClaims($serverSession);
    }
}
