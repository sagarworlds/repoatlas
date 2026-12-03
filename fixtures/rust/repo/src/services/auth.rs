use crate::inline_mod::helper;
use crate::models::User;
use crate::models::user::User as UserAlias;
use serde::Serialize;
use std::collections::HashMap;

pub fn register() {
    let _map: HashMap<String, String>;
    let u = User::new(1);
    u.save();
    let u2 = UserAlias::create_default();
    u2.save();
    helper();
    println!("registered");
    missing_internal();
}

pub fn serialize_check<T: Serialize>(_v: T) {}
