pub mod models;
pub mod services;
pub mod broken;

pub mod inline_mod {
    pub fn helper() {}
}

pub fn boot() {
    services::auth::register();
}
