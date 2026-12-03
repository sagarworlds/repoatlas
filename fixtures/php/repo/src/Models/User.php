<?php
namespace App\Models;

class User extends BaseModel
{
    public function __construct(public string $name) {}

    public static function create(string $name): User
    {
        return new User($name);
    }

    public function save(): void
    {
        $this->audit();
        parent::save();
    }
}
