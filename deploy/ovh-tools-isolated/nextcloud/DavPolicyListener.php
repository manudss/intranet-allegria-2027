<?php

declare(strict_types=1);

namespace OCA\UserOIDC\Alegria;

use Alegria\Nextcloud\ProviderBinding;
use OCA\DAV\Events\SabrePluginAddEvent;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\IConfig;
use OCP\IGroupManager;
use OCP\IUserSession;
use Sabre\DAV\Exception\Forbidden;

require_once __DIR__ . '/ProviderBinding.php';

/** Policy runs after Sabre authenticates the native request, including app-password clients. */
final class DavPolicyListener implements IEventListener {
    public function __construct(
        private readonly IConfig $config,
        private readonly IGroupManager $groups,
        private readonly IUserSession $userSession,
    ) {}

    public function handle(Event $event): void {
        if (!$event instanceof SabrePluginAddEvent || $this->config->getSystemValueString('alegria_oidc_binding_file', '') === '') {
            return;
        }
        $event->getServer()->on('beforeMethod:*', function (): void {
            $uid = $this->userSession->getUser()?->getUID();
            if ($uid === null || $this->groups->isAdmin($uid)) {
                return;
            }
            try {
                $decision = ProviderBinding::fromNextcloud($this->config)->allowsMappedUid($uid);
            } catch (\Throwable) {
                $decision = false;
            }
            if ($decision === false) {
                throw new Forbidden('Alegria access denied.');
            }
        }, 20);
    }
}
