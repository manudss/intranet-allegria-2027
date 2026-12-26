<?php

declare(strict_types=1);

namespace Alegria\Nextcloud;

require_once __DIR__ . '/Admission.php';

/** Explicit issuer/subject to existing UID mapping. Never resolves an account by e-mail. */
final class ProviderBinding {
    private array $uidBySubject = [];
    private array $subjectByUid = [];
    private array $retiredUids = [];
    private readonly string $issuer;
    private readonly Admission $policy;
    private readonly string $provider;

    public function __construct(array $config, callable $post) {
        $this->provider = $config['provider'] ?? '';
        $this->issuer = $config['issuer'] ?? '';
        $protected = $config['protectedUids'] ?? [];
        $records = $config['bindings'] ?? [];
        $retired = $config['retiredUids'] ?? [];
        if (!preg_match('/\A[A-Za-z0-9_-]{1,64}\z/', $this->provider) ||
            !is_array($protected) || !is_array($records) || !is_array($retired) ||
            count($protected) === 0 || count($records) + count($retired) > 5000) {
            throw new \InvalidArgumentException('Invalid Nextcloud identity mapping');
        }
        $this->policy = new Admission($config['intranetOrigin'] ?? '', $this->issuer, $config['credential'] ?? '', $post);
        $seen = [];
        $protected = array_map('strtolower', $protected);
        foreach ($records as $record) {
            $sub = $record['sub'] ?? null;
            $uid = $record['nativeUid'] ?? null;
            if (!is_string($sub) || !preg_match('/\A[^\s\p{Cc}]{1,128}\z/u', $sub) ||
                !is_string($uid) || !preg_match('/\A[A-Za-z0-9_@.+-]{1,64}\z/', $uid) ||
                isset($this->uidBySubject[$sub]) || isset($seen[strtolower($uid)]) || in_array(strtolower($uid), $protected, true)) {
                throw new \InvalidArgumentException('Ambiguous or protected Nextcloud identity mapping');
            }
            $seen[strtolower($uid)] = true;
            $this->uidBySubject[$sub] = $uid;
            $this->subjectByUid[$uid] = $sub;
        }
        foreach ($retired as $uid) {
            if (!is_string($uid) || !preg_match('/\A[A-Za-z0-9_@.+-]{1,64}\z/', $uid) ||
                isset($seen[strtolower($uid)]) || in_array(strtolower($uid), $protected, true)) {
                throw new \InvalidArgumentException('Ambiguous or protected retired Nextcloud UID');
            }
            $seen[strtolower($uid)] = true;
            $this->retiredUids[$uid] = true;
        }
    }

    public function targetUid(string $provider, array $verified): ?string {
        $sub = $verified['sub'] ?? null;
        if ($provider !== $this->provider || !is_string($sub) || !isset($this->uidBySubject[$sub])) {
            return null;
        }
        return $this->policy->allowsClaims($verified) ? $this->uidBySubject[$sub] : null;
    }

    /** null means this UID is not managed by Alegria; leave existing native authentication in place. */
    public function allowsMappedUid(string $uid): ?bool {
        if (isset($this->retiredUids[$uid])) {
            return false;
        }
        if (!isset($this->subjectByUid[$uid])) {
            return null;
        }
        return $this->policy->allowsClaims(['iss' => $this->issuer, 'sub' => $this->subjectByUid[$uid]]);
    }

    public static function fromNextcloud(\OCP\IConfig $config): self {
        return self::fromFile(
            $config->getSystemValueString('alegria_oidc_binding_file', ''),
            static function (string $url, array $headers, string $body): array {
                $http = \OCP\Server::get(\OCP\Http\Client\IClientService::class)->newClient();
                $reply = $http->post($url, [
                    'headers' => $headers, 'body' => $body, 'verify' => true,
                    'allow_redirects' => false, 'http_errors' => false, 'timeout' => 3.5, 'connect_timeout' => 1.5,
                ]);
                return ['status' => $reply->getStatusCode(), 'body' => $reply->getBody()];
            },
        );
    }

    /** The sealed file is outside the web root and only readable by the app service. The path is server config. */
    public static function fromFile(string $path, callable $post): self {
        if (!str_starts_with($path, '/') || !is_file($path) || is_link($path) || !is_readable($path) || (fileperms($path) & 0027) !== 0) {
            throw new \RuntimeException('Private Nextcloud mapping file unavailable');
        }
        $content = file_get_contents($path, false, null, 0, 524289);
        if (!is_string($content) || strlen($content) > 524288) {
            throw new \RuntimeException('Private Nextcloud mapping file invalid');
        }
        return new self(json_decode($content, true, 16, JSON_THROW_ON_ERROR), $post);
    }
}
