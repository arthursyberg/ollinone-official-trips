fn main() {
    // `sqlx::migrate!` reads them at compile time, which Cargo can't see.
    println!("cargo:rerun-if-changed=migrations");
}
