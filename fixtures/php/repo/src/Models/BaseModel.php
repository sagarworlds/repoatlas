<?php
namespace App\Models;

use App\Contracts\Saveable;

trait AuditTrait
{
    public function audit(): void {}
}

class BaseModel implements Saveable
{
    use AuditTrait;

    public function save(): void
    {
        $this->validate();
    }

    public function validate(): void {}
}
