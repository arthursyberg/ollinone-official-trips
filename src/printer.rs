//! Makes the itinerary PDF with Typst, in memory only.
//!
//! What someone typed gets to Typst as data and never as part of a program, so
//! it can't do anything there. Typst sees that data, the template and the
//! fonts, and is refused every other file.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, OnceLock},
};

use anyhow::{Context, anyhow};
use serde::Serialize;
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore},
    task,
};
use typst::{
    Library, LibraryExt, World, comemo,
    diag::{FileError, FileResult, SourceDiagnostic},
    foundations::{Bytes, Datetime, Duration, Smart},
    syntax::{FileId, RootedPath, Source, VirtualPath, VirtualRoot},
    text::{Font, FontBook},
    utils::LazyHash,
};
use typst_layout::PagedDocument;
use typst_pdf::PdfOptions;

use crate::itinerary::Itinerary;

/// Keeps many PDFs at once from filling the memory of a household's machine:
/// it makes one at a time.
pub struct Printer {
    fonts: Arc<PathBuf>,
    turns: Arc<Semaphore>,
    press: Arc<OnceLock<Press>>,
}

/// Whoever has it makes the next PDF. Wait for it before reading what goes in
/// the PDF, so that those who wait take no memory.
pub struct Turn {
    fonts: Arc<PathBuf>,
    press: Arc<OnceLock<Press>>,
    _turn: OwnedSemaphorePermit,
}

impl Printer {
    pub fn new(fonts: &Path) -> Self {
        Self {
            fonts: Arc::new(fonts.to_owned()),
            turns: Arc::new(Semaphore::new(1)),
            press: Arc::default(),
        }
    }

    pub async fn turn(&self) -> anyhow::Result<Turn> {
        Ok(Turn {
            _turn: self.turns.clone().acquire_owned().await?,
            fonts: self.fonts.clone(),
            press: self.press.clone(),
        })
    }
}

impl Turn {
    pub async fn print(self, itinerary: Itinerary) -> anyhow::Result<Vec<u8>> {
        // The turn goes along, and ends with the work even if nobody waits for it any more.
        task::spawn_blocking(move || {
            let press = match self.press.get() {
                Some(press) => press,
                None => {
                    let press = Press::set_up(&self.fonts)?;
                    self.press.get_or_init(|| press)
                }
            };
            press.print(&itinerary)
        })
        .await?
    }
}

/// What is the same for every PDF. It takes a moment to set up, so the first
/// PDF does it.
struct Press {
    library: LazyHash<Library>,
    book: LazyHash<FontBook>,
    fonts: Vec<Font>,
    template: Source,
    data: FileId,
}

/// The font of a Trip's name.
const LETTERING: &str = "Bowlby One";

impl Press {
    fn set_up(folder: &Path) -> anyhow::Result<Self> {
        let mut paths = Vec::new();
        for file in fs::read_dir(folder).with_context(|| format!("the fonts in {}", folder.display()))? {
            let path = file?.path();
            if path
                .extension()
                .is_some_and(|ending| ending == "ttf" || ending == "ttc")
            {
                paths.push(path);
            }
        }
        paths.sort();
        let mut fonts = Vec::new();
        for path in paths {
            // SAFETY: nothing changes the fonts while Trips runs. In the image, nothing can.
            let file = unsafe { memmap2::Mmap::map(&fs::File::open(&path)?)? };
            fonts.extend(Font::iter(Bytes::new(file)));
        }
        Ok(Self {
            library: LazyHash::new(Library::default()),
            book: LazyHash::new(FontBook::from_fonts(&fonts)),
            fonts,
            template: Source::new(file("itinerary.typ")?, include_str!("itinerary.typ").into()),
            data: file("itinerary.json")?,
        })
    }

    fn print(&self, itinerary: &Itinerary) -> anyhow::Result<Vec<u8>> {
        #[derive(Serialize)]
        struct Data<'a> {
            #[serde(flatten)]
            itinerary: &'a Itinerary,
            /// Whether the lettering's font has every letter of the name.
            lettered: bool,
        }
        // Typst remembers what it did. That is dropped last, whatever happens here:
        // it holds what is in the Trip, and would add up.
        let _forgetting = Forgetting;
        let data = serde_json::to_vec(&Data {
            itinerary,
            lettered: self.can_letter(&itinerary.name.text),
        })?;
        let sheet = Sheet {
            press: self,
            data: Bytes::new(data),
        };
        let document: PagedDocument = typst::compile(&sheet).output.map_err(|errors| failure(&errors))?;
        let options = PdfOptions {
            creator: Smart::Custom(Some("Trips".into())),
            ..PdfOptions::default()
        };
        typst_pdf::pdf(&document, &options).map_err(|errors| failure(&errors))
    }

    fn can_letter(&self, name: &str) -> bool {
        let font = self.fonts.iter().find(|font| font.info().family == LETTERING);
        font.is_some_and(|font| {
            name.chars()
                .all(|c| c == '\u{200B}' || font.info().coverage.contains(c.into()))
        })
    }
}

struct Forgetting;

impl Drop for Forgetting {
    fn drop(&mut self) {
        comemo::evict(0);
    }
}

fn file(name: &str) -> anyhow::Result<FileId> {
    let path = VirtualPath::new(name).map_err(|error| anyhow!("{error:?}"))?;
    Ok(RootedPath::new(VirtualRoot::Project, path).intern())
}

fn failure(errors: &[SourceDiagnostic]) -> anyhow::Error {
    let messages: Vec<&str> = errors.iter().map(|error| error.message.as_str()).collect();
    anyhow!("making a PDF: {}", messages.join("; "))
}

/// All that Typst can see of the world while it makes one PDF.
struct Sheet<'a> {
    press: &'a Press,
    data: Bytes,
}

impl World for Sheet<'_> {
    fn library(&self) -> &LazyHash<Library> {
        &self.press.library
    }

    fn book(&self) -> &LazyHash<FontBook> {
        &self.press.book
    }

    fn main(&self) -> FileId {
        self.press.template.id()
    }

    fn source(&self, id: FileId) -> FileResult<Source> {
        if id == self.main() {
            Ok(self.press.template.clone())
        } else {
            Err(FileError::AccessDenied)
        }
    }

    fn file(&self, id: FileId) -> FileResult<Bytes> {
        if id == self.press.data {
            Ok(self.data.clone())
        } else {
            Err(FileError::AccessDenied)
        }
    }

    fn font(&self, index: usize) -> Option<Font> {
        self.press.fonts.get(index).cloned()
    }

    fn today(&self, _: Option<Duration>) -> Option<Datetime> {
        None
    }
}
