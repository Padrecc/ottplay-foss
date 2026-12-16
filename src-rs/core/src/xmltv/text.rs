//! Shared XMLTV text.
//!
//! A large public guide repeats programme titles and descriptions heavily (about
//! two thirds of the retained description bytes in the measured feed are
//! duplicates), so identical text is interned once per ingest instead of being
//! stored per record. Records keep a reference-counted handle, which keeps a
//! full guide several times smaller than owned `String` fields.
use std::borrow::Borrow;
use std::cell::RefCell;
use std::collections::HashMap;
use std::fmt;
use std::ops::Deref;
use std::sync::Arc;

/// One interned guide string. Cloning shares the allocation; equality, hashing
/// and ordering are those of the text, so records behave as they did with
/// `String` fields.
#[derive(Clone, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct GuideText(Arc<str>);

impl GuideText {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl Deref for GuideText {
    type Target = str;

    fn deref(&self) -> &str {
        &self.0
    }
}

impl AsRef<str> for GuideText {
    fn as_ref(&self) -> &str {
        &self.0
    }
}

impl Borrow<str> for GuideText {
    fn borrow(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for GuideText {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Debug::fmt(&*self.0, formatter)
    }
}

impl fmt::Display for GuideText {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl From<&str> for GuideText {
    fn from(value: &str) -> Self {
        Self(Arc::from(value))
    }
}

impl From<String> for GuideText {
    fn from(value: String) -> Self {
        Self(Arc::from(value))
    }
}

impl From<&String> for GuideText {
    fn from(value: &String) -> Self {
        Self(Arc::from(value.as_str()))
    }
}

impl From<std::borrow::Cow<'_, str>> for GuideText {
    fn from(value: std::borrow::Cow<'_, str>) -> Self {
        Self(Arc::from(value.as_ref()))
    }
}

impl PartialEq<str> for GuideText {
    fn eq(&self, other: &str) -> bool {
        &*self.0 == other
    }
}

impl PartialEq<&str> for GuideText {
    fn eq(&self, other: &&str) -> bool {
        &*self.0 == *other
    }
}

impl PartialEq<String> for GuideText {
    fn eq(&self, other: &String) -> bool {
        &*self.0 == other.as_str()
    }
}

impl serde::Serialize for GuideText {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0)
    }
}

impl<'de> serde::Deserialize<'de> for GuideText {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        String::deserialize(deserializer).map(Self::from)
    }
}

/// Per-ingest intern table. It lives only while a source is being parsed; the
/// published records keep their own shares of every interned string.
#[derive(Default)]
pub struct Interner {
    table: RefCell<HashMap<Arc<str>, ()>>,
}

impl Interner {
    pub fn intern(&self, value: &str) -> GuideText {
        let mut table = self.table.borrow_mut();
        if let Some((shared, ())) = table.get_key_value(value) {
            return GuideText(shared.clone());
        }
        let shared: Arc<str> = Arc::from(value);
        table.insert(shared.clone(), ());
        GuideText(shared)
    }

    /// Distinct strings retained by this ingest; reported by the memory probe.
    pub fn len(&self) -> usize {
        self.table.borrow().len()
    }

    pub fn is_empty(&self) -> bool {
        self.table.borrow().is_empty()
    }
}
