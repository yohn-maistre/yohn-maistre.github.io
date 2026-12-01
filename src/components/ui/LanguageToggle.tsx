
import { Languages } from 'lucide-react';
import { Button } from './button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './dropdown-menu';

// Import our i18n utilities
import { getLocalizedPath, parseContentUrl, getContentPath } from '@/lib/i18n-utils';

export function LanguageToggle() {
  const languages = [
    {
      name: 'English',
      code: 'en',
    },
    {
      name: 'Bahasa Indonesia',
      code: 'id',
    },
  ];

  const getLocalizedUrl = (targetLocale: string) => {
    const pathname = window.location.pathname;
    const defaultLocale = 'en';
    
    // Parse content URL
    const contentInfo = parseContentUrl(pathname);
    
    if (contentInfo) {
      // For content pages (blog/mind-garden), build the URL.
      // The /id/* dynamic routes use EN-fallback so the user always lands on
      // a real page — never a 404 — even when no translation exists yet.
      const contentUrl = getContentPath(
        contentInfo.collection,
        contentInfo.slug,
        targetLocale,
        defaultLocale
      );
      return contentUrl;
    }
    
    // For regular pages
    const pathParts = pathname.split('/').filter(Boolean);
    const hasLocalePrefix = pathParts.length > 0 && languages.some(lang => lang.code === pathParts[0]);
    
    let basePath: string;
    if (hasLocalePrefix) {
      basePath = '/' + pathParts.slice(1).join('/');
    } else {
      basePath = pathname;
    }
    
    if (basePath === '' || basePath === '/') {
      basePath = '/';
    } else {
      // Remove trailing slash for consistent comparison
      basePath = basePath.replace(/\/$/, '');
    }
    
    // Known Indonesian pages and localized sub-route prefixes
    const indonesianPages = ['/', '/archives', '/blog', '/mind-garden', '/tags', '/about', '/projects', '/media', '/links', '/search', '/resume'];
    const indonesianPrefixes = ['/tags/', '/archives/'];
    const hasIndonesianPage =
      indonesianPages.includes(basePath) ||
      indonesianPrefixes.some((prefix) => basePath.startsWith(prefix));

    // If switching to Indonesian and page doesn't exist, fallback to homepage
    if (targetLocale !== defaultLocale && !hasIndonesianPage) {
      return getLocalizedPath('/', targetLocale, defaultLocale);
    }

    return getLocalizedPath(basePath, targetLocale, defaultLocale);
  };

  const switchLanguage = (targetLocale: string) => {
    const nextUrl = getLocalizedUrl(targetLocale);
    const astroNav = (window as unknown as { __astroNavigate?: (path: string) => void }).__astroNavigate;
    if (typeof astroNav === 'function') {
      astroNav(nextUrl);
    } else {
      window.location.href = nextUrl;
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon">
          <Languages className="h-[1.2rem] w-[1.2rem]" />
          <span className="sr-only">Toggle language</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {languages.map((lang) => (
          <DropdownMenuItem
            key={lang.code}
            onClick={() => switchLanguage(lang.code)}
          >
            {lang.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
