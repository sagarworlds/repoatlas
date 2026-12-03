<?php
namespace App\Services;

use App\Models\User;
use App\Models\User as UserAlias;
use Monolog\Logger;

class AuthService
{
    public function __construct(private BillingService $billing) {}

    public static function helper(): void {}

    public static function verify(User $user): bool
    {
        $user->audit();
        return true;
    }

    public function register(): void
    {
        static::helper();
        $created = User::create("ada");
        $u = new UserAlias("bob");
        $u->save();
        $this->billing->charge($u);
        $log = new Logger("app");
        $log->info("ok");
        missing_php_fn();
    }
}
