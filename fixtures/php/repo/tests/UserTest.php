<?php
namespace App\Tests;

use App\Models\User;

class UserTest
{
    public function testSavesUser(): void
    {
        $u = new User("test");
        $u->save();
    }
}
