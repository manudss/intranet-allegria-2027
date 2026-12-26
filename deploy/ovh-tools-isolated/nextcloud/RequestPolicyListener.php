<?php

declare(strict_types=1);

namespace OCA\UserOIDC\Alegria;

use Alegria\Nextcloud\ProviderBinding;
use OCP\App\Events\AppsLoadedEvent;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\IConfig;
use OCP\IGroupManager;
use OCP\ISession;
use OCP\IUserSession;

require_once __DIR__ . '/ProviderBinding.php';

/** The native browser and OCS entry points dispatch this after authenticating the request. */
final class RequestPolicyListener implements IEventListener {
    public function __construct(
        private readonly IConfig $config,
        private readonly IGroupManager $groups,
        private readonly ISession $session,
        private readonly IUserSession $userSession,
    ) {}

    public function handle(Event $event): void {
        if (!$event instanceof AppsLoadedEvent) {
            return;
        }
        $bound = $this->session->get('alegria.oidc.bound');
        $uid = $this->userSession->getUser()?->getUID();
        if ($bound === null && ($uid === null || $this->groups->isAdmin($uid) ||
            $this->config->getSystemValueString('alegria_oidc_binding_file', '') === '')) {
            return;
        }
        try {
            $binding = ProviderBinding::fromNextcloud($this->config);
            if ($bound === null && $uid !== null && $binding->allowsMappedUid($uid) !== false) {
                return;
            }
            if (is_array($bound) && $uid !== null && !$this->groups->isAdmin($uid) &&
                $uid === ($bound['nativeUid'] ?? null) &&
                $uid === $binding->targetUid($bound['provider'] ?? '', $bound)) {
                return;
            }
        } catch (\Throwable) {
            // Policy or mapping errors never grant access.
        }
        if ($bound !== null) {
            try {
                $this->userSession->logout();
            } catch (\Throwable) {
                // The request must still stop before reaching the route.
            }
        }
        header('Cache-Control: no-store');
        http_response_code(403);
        exit;
    }
}
