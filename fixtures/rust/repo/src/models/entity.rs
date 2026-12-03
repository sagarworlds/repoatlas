pub trait Entity {
    fn id(&self) -> u64;
}

pub trait Named: Entity {
    fn label(&self) -> u64;
}
