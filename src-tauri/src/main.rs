#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;

fn main() {
    let mut args = std::env::args().skip(1).peekable();
    if args.peek().is_some_and(|arg| arg == "--p1-ui-check") {
        args.next();
        if let Some(directory) = args.next() {
            dragon_kings_table::run_with_data(None, Some(PathBuf::from(directory)));
            return;
        }
        std::process::exit(2);
    }
    if args.peek().is_some_and(|arg| arg == "--p0-ui-check") {
        args.next();
        if let Some(output) = args.next() {
            dragon_kings_table::run(Some(PathBuf::from(output)));
            return;
        }
        std::process::exit(2);
    }
    match dragon_kings_table::p0::cli(&mut args) {
        Ok(Some(output)) => println!("{output}"),
        Ok(None) => dragon_kings_table::run(None),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}
