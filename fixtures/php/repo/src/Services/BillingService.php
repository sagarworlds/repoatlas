<?php
namespace App\Services;

use App\Models\User;

class BillingService
{
    public function charge(User $user): void
    {
        if (AuthService::verify($user)) {
            $user->save();
        }
    }
}
