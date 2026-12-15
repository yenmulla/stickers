package com.twitsticker.app;

import java.util.ArrayList;
import java.util.List;

public class Sticker {
    public String imageFileName;
    public List<String> emojis;
    public String accessibilityText = "";
    public String soundFileName = "";
    public long size;

    public Sticker(String imageFileName, List<String> emojis) {
        this.imageFileName = imageFileName;
        this.emojis = emojis != null ? emojis : new ArrayList<>();
        this.accessibilityText = "";
        this.soundFileName = "";
    }

    public Sticker(String imageFileName, List<String> emojis, String accessibilityText) {
        this.imageFileName = imageFileName;
        this.emojis = emojis != null ? emojis : new ArrayList<>();
        this.accessibilityText = accessibilityText != null ? accessibilityText : "";
        this.soundFileName = "";
    }

    public Sticker(String imageFileName, List<String> emojis, String accessibilityText, String soundFileName) {
        this.imageFileName = imageFileName;
        this.emojis = emojis != null ? emojis : new ArrayList<>();
        this.accessibilityText = accessibilityText != null ? accessibilityText : "";
        this.soundFileName = soundFileName != null ? soundFileName : "";
    }
}


