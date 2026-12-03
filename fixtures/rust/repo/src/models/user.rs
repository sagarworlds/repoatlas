use crate::models::entity::Entity;

pub struct User {
    pub id_val: u64,
}

impl User {
    pub fn new(id_val: u64) -> Self {
        User { id_val }
    }

    pub fn create_default() -> User {
        Self::new(0)
    }

    pub fn save(&self) {
        self.validate();
    }

    fn validate(&self) {}
}

impl Entity for User {
    fn id(&self) -> u64 {
        self.id_val
    }
}
