use sample_app::models::User;

#[test]
fn creates_and_saves_user() {
    let u = User::new(42);
    u.save();
}
